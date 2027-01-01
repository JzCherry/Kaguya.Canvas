using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace KaguyaCanvasHost;

internal sealed class ClipboardReadAttempt
{
    public bool OpenFailed { get; set; }
    public bool HasImageHint { get; set; }
    public List<string> ImageFilePaths { get; } = new();
    public byte[]? RawPngBytes { get; set; }
    public byte[]? RawDibBytes { get; set; }
    public bool NeedsGdiBitmapFallback { get; set; }
    public string FormatSummary { get; set; } = string.Empty;
}

internal static class ClipboardImageReader
{
    private const uint CF_BITMAP = 2;
    private const uint CF_DIB = 8;
    private const uint CF_HDROP = 15;
    private const uint CF_DIBV5 = 17;

    private const long MaxClipboardBytes = 512L * 1024 * 1024;
    private const long MaxPixelCount = 200_000_000L;
    private const int MaxFormatSummaryCount = 16;

    private static readonly uint FormatPng = RegisterClipboardFormatW("PNG");
    private static readonly uint FormatImagePng = RegisterClipboardFormatW("image/png");

    private static readonly byte[] PngSignature = { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool OpenClipboard(IntPtr hWndNewOwner);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseClipboard();

    [DllImport("user32.dll")]
    private static extern bool IsClipboardFormatAvailable(uint format);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint RegisterClipboardFormatW(string lpszFormat);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr GetClipboardData(uint uFormat);

    [DllImport("user32.dll")]
    private static extern uint EnumClipboardFormats(uint format);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClipboardFormatNameW(uint format, StringBuilder lpszFormatName, int cchMaxCount);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalLock(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalUnlock(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern nuint GlobalSize(IntPtr hMem);

    internal static ClipboardReadAttempt CaptureOnStaThread(ISet<string> allowedExtensions)
    {
        var attempt = new ClipboardReadAttempt();

        try
        {
            if (Clipboard.ContainsFileDropList())
            {
                var dropList = Clipboard.GetFileDropList();
                if (dropList != null)
                {
                    foreach (string? rawPath in dropList)
                    {
                        string path = (rawPath ?? string.Empty).Trim().Trim('"');
                        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) continue;
                        string ext = Path.GetExtension(path);
                        if (!allowedExtensions.Contains(ext)) continue;
                        attempt.ImageFilePaths.Add(path);
                    }
                }
                if (attempt.ImageFilePaths.Count > 0)
                {
                    attempt.HasImageHint = true;
                    attempt.FormatSummary = "CF_HDROP";
                    return attempt;
                }
            }
        }
        catch (ExternalException)
        {
            attempt.OpenFailed = true;
            attempt.HasImageHint = true;
            attempt.FormatSummary = "busy-drop";
            return attempt;
        }
        catch
        {
            // Continue to native clipboard inspection.
        }

        if (!OpenClipboard(IntPtr.Zero))
        {
            attempt.OpenFailed = true;
            attempt.HasImageHint = true;
            attempt.FormatSummary = "open-failed";
            return attempt;
        }

        try
        {
            var summary = new List<string>(MaxFormatSummaryCount);
            uint fmt = 0;
            while ((fmt = EnumClipboardFormats(fmt)) != 0)
            {
                string label = DescribeFormat(fmt);
                if (summary.Count < MaxFormatSummaryCount && !string.IsNullOrEmpty(label))
                {
                    summary.Add(label);
                }

                if (fmt == CF_DIBV5 || fmt == CF_DIB || fmt == CF_BITMAP ||
                    (FormatPng != 0 && fmt == FormatPng) ||
                    (FormatImagePng != 0 && fmt == FormatImagePng) ||
                    IsImageRelatedFormatName(label))
                {
                    attempt.HasImageHint = true;
                }
            }
            attempt.FormatSummary = string.Join(",", summary);

            // Priority 1: native PNG stream
            byte[]? pngBytes = null;
            if (FormatPng != 0 && IsClipboardFormatAvailable(FormatPng))
            {
                pngBytes = ReadGlobalBytes(FormatPng);
            }
            if (!IsValidPng(pngBytes) && FormatImagePng != 0 && IsClipboardFormatAvailable(FormatImagePng))
            {
                pngBytes = ReadGlobalBytes(FormatImagePng);
            }
            if (IsValidPng(pngBytes))
            {
                attempt.RawPngBytes = pngBytes;
                attempt.HasImageHint = true;
                return attempt;
            }

            // Priority 2: CF_DIBV5 (preserves alpha channel for Photoshop layers)
            if (IsClipboardFormatAvailable(CF_DIBV5))
            {
                byte[]? dibV5 = ReadGlobalBytes(CF_DIBV5);
                if (dibV5 != null && dibV5.Length >= 40)
                {
                    attempt.RawDibBytes = dibV5;
                    attempt.HasImageHint = true;
                    return attempt;
                }
            }

            // Priority 3: CF_DIB
            if (IsClipboardFormatAvailable(CF_DIB))
            {
                byte[]? dib = ReadGlobalBytes(CF_DIB);
                if (dib != null && dib.Length >= 40)
                {
                    attempt.RawDibBytes = dib;
                    attempt.HasImageHint = true;
                    return attempt;
                }
            }

            // Priority 4: CF_BITMAP fallback via GDI+ outside the clipboard lock
            if (IsClipboardFormatAvailable(CF_BITMAP))
            {
                attempt.HasImageHint = true;
                attempt.NeedsGdiBitmapFallback = true;
            }
        }
        finally
        {
            CloseClipboard();
        }

        if (attempt.NeedsGdiBitmapFallback)
        {
            if (TryCaptureGdiBitmapPng(out byte[]? gdiPng, out bool busy))
            {
                attempt.RawPngBytes = gdiPng;
                attempt.HasImageHint = true;
            }
            else if (busy)
            {
                attempt.OpenFailed = true;
                attempt.HasImageHint = true;
            }
        }

        return attempt;
    }

    internal static bool TryCaptureGdiBitmapPngOnSta(out byte[]? pngBytes, out bool openFailed)
    {
        return TryCaptureGdiBitmapPng(out pngBytes, out openFailed);
    }

    private static bool TryCaptureGdiBitmapPng(out byte[]? pngBytes, out bool openFailed)
    {
        pngBytes = null;
        openFailed = false;
        try
        {
            if (!Clipboard.ContainsImage()) return false;
            using Image? img = Clipboard.GetImage();
            if (img == null || img.Width <= 0 || img.Height <= 0) return false;
            if ((long)img.Width * img.Height > MaxPixelCount) return false;
            using var ms = new MemoryStream();
            img.Save(ms, ImageFormat.Png);
            byte[] encoded = ms.ToArray();
            if (IsValidPng(encoded))
            {
                pngBytes = encoded;
                return true;
            }
            return false;
        }
        catch (ExternalException)
        {
            openFailed = true;
            return false;
        }
        catch
        {
            return false;
        }
    }

    private static byte[]? ReadGlobalBytes(uint format)
    {
        IntPtr handle = GetClipboardData(format);
        if (handle == IntPtr.Zero) return null;

        nuint rawSize = GlobalSize(handle);
        if (rawSize == 0 || rawSize > (nuint)MaxClipboardBytes) return null;

        int size = (int)rawSize;
        IntPtr ptr = GlobalLock(handle);
        if (ptr == IntPtr.Zero) return null;

        try
        {
            var buffer = new byte[size];
            Marshal.Copy(ptr, buffer, 0, size);
            return buffer;
        }
        catch
        {
            return null;
        }
        finally
        {
            // Never call GlobalFree on clipboard-owned handles.
            GlobalUnlock(handle);
        }
    }

    private static string DescribeFormat(uint fmt)
    {
        return fmt switch
        {
            CF_BITMAP => "CF_BITMAP",
            CF_DIB => "CF_DIB",
            CF_HDROP => "CF_HDROP",
            CF_DIBV5 => "CF_DIBV5",
            _ => ReadAsciiFormatName(fmt)
        };
    }

    private static string ReadAsciiFormatName(uint fmt)
    {
        var sb = new StringBuilder(128);
        int len = GetClipboardFormatNameW(fmt, sb, sb.Capacity);
        if (len <= 0) return "FMT_" + fmt;
        var clean = new StringBuilder(len);
        for (int i = 0; i < len; i++)
        {
            char c = sb[i];
            if (c >= 0x20 && c <= 0x7E && c != ',')
            {
                clean.Append(c);
            }
        }
        return clean.Length > 0 ? clean.ToString() : "FMT_" + fmt;
    }

    private static bool IsImageRelatedFormatName(string label)
    {
        if (string.IsNullOrEmpty(label)) return false;
        return label.Contains("PNG", StringComparison.OrdinalIgnoreCase) ||
               label.Contains("Photoshop", StringComparison.OrdinalIgnoreCase) ||
               label.Contains("Bitmap", StringComparison.OrdinalIgnoreCase) ||
               label.Contains("DIB", StringComparison.OrdinalIgnoreCase) ||
               label.Contains("image/", StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsValidPng(byte[]? data)
    {
        if (data == null || data.Length < 24) return false;
        for (int i = 0; i < PngSignature.Length; i++)
        {
            if (data[i] != PngSignature[i]) return false;
        }
        // First chunk should be IHDR (49 48 44 52) at offset 12.
        if (data[12] != 0x49 || data[13] != 0x48 || data[14] != 0x44 || data[15] != 0x52)
        {
            return false;
        }
        uint width = ReadUInt32BE(data, 16);
        uint height = ReadUInt32BE(data, 20);
        if (width == 0 || height == 0) return false;
        return (long)width * height <= MaxPixelCount;
    }

    internal static bool TryConvertDibToPng(byte[]? dib, out byte[]? pngBytes)
    {
        pngBytes = null;
        if (dib == null || dib.Length < 40) return false;

        try
        {
            uint headerSize = ReadUInt32LE(dib, 0);
            if (headerSize < 40 || headerSize > dib.Length) return false;

            int width = ReadInt32LE(dib, 4);
            int rawHeight = ReadInt32LE(dib, 8);
            ushort planes = ReadUInt16LE(dib, 12);
            ushort bpp = ReadUInt16LE(dib, 14);
            uint compression = ReadUInt32LE(dib, 16);
            uint clrUsed = ReadUInt32LE(dib, 32);

            if (rawHeight == int.MinValue) return false;
            bool topDown = rawHeight < 0;
            int height = Math.Abs(rawHeight);

            if (width <= 0 || height <= 0 || planes != 1) return false;
            if ((long)width * height > MaxPixelCount) return false;

            if (bpp == 32 && (compression == 0 || compression == 3))
            {
                if (TryConvertDib32ToPng(dib, headerSize, width, height, topDown, compression, clrUsed, out pngBytes))
                {
                    return true;
                }
            }

            return TryConvertDibViaBmpHeader(dib, headerSize, bpp, compression, clrUsed, out pngBytes);
        }
        catch
        {
            pngBytes = null;
            return false;
        }
    }

    private static bool TryConvertDib32ToPng(
        byte[] dib,
        uint headerSize,
        int width,
        int height,
        bool topDown,
        uint compression,
        uint clrUsed,
        out byte[]? pngBytes)
    {
        pngBytes = null;
        uint rMask = 0x00FF0000u;
        uint gMask = 0x0000FF00u;
        uint bMask = 0x000000FFu;
        uint aMask = 0xFF000000u;
        long pixelOffset;

        if (compression == 3)
        {
            if (headerSize == 40)
            {
                if (dib.Length < 52) return false;
                rMask = ReadUInt32LE(dib, 40);
                gMask = ReadUInt32LE(dib, 44);
                bMask = ReadUInt32LE(dib, 48);
                aMask = 0;
                pixelOffset = 52L + (long)clrUsed * 4L;
            }
            else if (headerSize >= 56)
            {
                rMask = ReadUInt32LE(dib, 40);
                gMask = ReadUInt32LE(dib, 44);
                bMask = ReadUInt32LE(dib, 48);
                aMask = ReadUInt32LE(dib, 52);
                pixelOffset = (long)headerSize + (long)clrUsed * 4L;

                // Compatibility for DIBV5 producers that duplicate RGB bitfield masks right after the 124-byte header.
                if (headerSize == 124 && clrUsed == 0 && dib.Length >= 136)
                {
                    uint profileSize = ReadUInt32LE(dib, 116);
                    long expectedWithExtraMasks = 124L + 12L + (long)width * 4L * height;
                    if (profileSize == 0 && dib.Length == expectedWithExtraMasks &&
                        ReadUInt32LE(dib, 124) == rMask &&
                        ReadUInt32LE(dib, 128) == gMask &&
                        ReadUInt32LE(dib, 132) == bMask)
                    {
                        pixelOffset = 136L;
                    }
                }
            }
            else
            {
                return false;
            }
        }
        else
        {
            pixelOffset = (long)headerSize + (long)clrUsed * 4L;
        }

        long rowBytes = (long)width * 4L;
        long totalBytes = rowBytes * height;
        if (pixelOffset < 0 || pixelOffset + totalBytes > dib.Length) return false;

        int rShift, gShift, bShift, aShift;
        uint rMax, gMax, bMax, aMax;
        ComputeMask(rMask, out rShift, out rMax);
        ComputeMask(gMask, out gShift, out gMax);
        ComputeMask(bMask, out bShift, out bMax);
        ComputeMask(aMask, out aShift, out aMax);

        bool hasAnyNonZeroAlpha = false;
        bool hasAnyNonZeroRgb = false;
        int stride = width * 4;
        var argb = new byte[(long)stride * height];

        for (int y = 0; y < height; y++)
        {
            int srcY = topDown ? y : (height - 1 - y);
            int srcRow = (int)(pixelOffset + (long)srcY * rowBytes);
            int dstRow = y * stride;

            for (int x = 0; x < width; x++)
            {
                int src = srcRow + x * 4;
                uint px = ReadUInt32LE(dib, src);
                byte r = ExtractChannel(px, rMask, rShift, rMax);
                byte g = ExtractChannel(px, gMask, gShift, gMax);
                byte b = ExtractChannel(px, bMask, bShift, bMax);
                byte a = aMask == 0 ? (byte)255 : ExtractChannel(px, aMask, aShift, aMax);

                if (a != 0) hasAnyNonZeroAlpha = true;
                if ((r | g | b) != 0) hasAnyNonZeroRgb = true;

                int dst = dstRow + x * 4;
                argb[dst] = b;
                argb[dst + 1] = g;
                argb[dst + 2] = r;
                argb[dst + 3] = a;
            }
        }

        bool forceOpaque = (aMask == 0) || (!hasAnyNonZeroAlpha && hasAnyNonZeroRgb);
        if (forceOpaque)
        {
            for (int i = 3; i < argb.Length; i += 4)
            {
                argb[i] = 255;
            }
        }

        using var bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        var rect = new Rectangle(0, 0, width, height);
        BitmapData bmpData = bitmap.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            long baseAddr = bmpData.Scan0.ToInt64();
            for (int y = 0; y < height; y++)
            {
                var rowPtr = new IntPtr(baseAddr + (long)y * bmpData.Stride);
                Marshal.Copy(argb, y * stride, rowPtr, stride);
            }
        }
        finally
        {
            bitmap.UnlockBits(bmpData);
        }

        using var ms = new MemoryStream();
        bitmap.Save(ms, ImageFormat.Png);
        byte[] encoded = ms.ToArray();
        if (!IsValidPng(encoded)) return false;
        pngBytes = encoded;
        return true;
    }

    private static bool TryConvertDibViaBmpHeader(
        byte[] dib,
        uint headerSize,
        ushort bpp,
        uint compression,
        uint clrUsed,
        out byte[]? pngBytes)
    {
        pngBytes = null;
        int paletteColors = 0;
        if (clrUsed > 0)
        {
            paletteColors = (int)Math.Min(clrUsed, 256u);
        }
        else if (bpp <= 8)
        {
            paletteColors = 1 << bpp;
        }

        long maskBytes = (headerSize == 40 && compression == 3) ? 12L : 0L;
        long pixelOffset = 14L + headerSize + maskBytes + (long)paletteColors * 4L;
        long fileSize = 14L + dib.Length;
        if (pixelOffset > fileSize || fileSize > MaxClipboardBytes) return false;

        var bmpBytes = new byte[fileSize];
        bmpBytes[0] = (byte)'B';
        bmpBytes[1] = (byte)'M';
        WriteUInt32LE(bmpBytes, 2, (uint)fileSize);
        WriteUInt32LE(bmpBytes, 10, (uint)pixelOffset);
        Buffer.BlockCopy(dib, 0, bmpBytes, 14, dib.Length);

        using var input = new MemoryStream(bmpBytes, false);
        using var bmp = new Bitmap(input);
        if (bmp.Width <= 0 || bmp.Height <= 0 || (long)bmp.Width * bmp.Height > MaxPixelCount)
        {
            return false;
        }

        using var output = new MemoryStream();
        bmp.Save(output, ImageFormat.Png);
        byte[] encoded = output.ToArray();
        if (!IsValidPng(encoded)) return false;
        pngBytes = encoded;
        return true;
    }

    private static void ComputeMask(uint mask, out int shift, out uint max)
    {
        if (mask == 0)
        {
            shift = 0;
            max = 0;
            return;
        }
        int s = 0;
        uint m = mask;
        while ((m & 1u) == 0u)
        {
            m >>= 1;
            s++;
        }
        shift = s;
        max = m;
    }

    private static byte ExtractChannel(uint pixel, uint mask, int shift, uint max)
    {
        if (mask == 0 || max == 0) return 0;
        uint value = (pixel & mask) >> shift;
        if (max == 255u) return (byte)value;
        return (byte)((value * 255u + (max >> 1)) / max);
    }

    private static ushort ReadUInt16LE(byte[] data, int offset) =>
        (ushort)(data[offset] | (data[offset + 1] << 8));

    private static int ReadInt32LE(byte[] data, int offset) =>
        data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24);

    private static uint ReadUInt32LE(byte[] data, int offset) =>
        (uint)(data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24));

    private static uint ReadUInt32BE(byte[] data, int offset) =>
        ((uint)data[offset] << 24) | ((uint)data[offset + 1] << 16) | ((uint)data[offset + 2] << 8) | data[offset + 3];

    private static void WriteUInt32LE(byte[] data, int offset, uint value)
    {
        data[offset] = (byte)(value & 0xFF);
        data[offset + 1] = (byte)((value >> 8) & 0xFF);
        data[offset + 2] = (byte)((value >> 16) & 0xFF);
        data[offset + 3] = (byte)((value >> 24) & 0xFF);
    }
}
