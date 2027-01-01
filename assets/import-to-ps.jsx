#target photoshop

var imagePath = "__KAGUYA_IMAGE_PATH__";
var filePaths = [
__KAGUYA_IMAGE_PATH_LIST__
];
var resultPath = "__KAGUYA_RESULT_PATH__";
var progressPath = "__KAGUYA_PROGRESS_PATH__";
var abortPath = "__KAGUYA_ABORT_PATH__";
var v = "";

if (!filePaths || filePaths.length === 0) {
    filePaths = [imagePath];
}

function c2t(value) { return app.charIDToTypeID(value); }
function s2t(value) { return app.stringIDToTypeID(value); }

function fileExists(path) {
    try { return new File(path).exists; } catch (e) { return false; }
}

function writeResult(path, content) {
    if (!path || path === "undefined" || path === "") return;
    try {
        var f = new File(path);
        f.encoding = "UTF8";
        f.open("w");
        f.write(content);
        f.close();
    } catch (e) {}
}

function isAborted() {
    if (!abortPath) return false;
    return fileExists(abortPath);
}

function writeProgress(current, total, layerName, filename) {
    // 保持静默极速内存操作，避免多图置入循环内同步磁盘 I/O 争用卡顿
}

function escapeJsonString(value) {
    var s = String(value || "");
    var result = "";
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (ch === "\\") { result += "\\\\"; }
        else if (ch === "\"") { result += "\\\""; }
        else if (ch === "\n") { result += "\\n"; }
        else if (ch === "\r") { result += "\\r"; }
        else if (ch === "\t") { result += "\\t"; }
        else { result += ch; }
    }
    return result;
}

function buildResultJson(requested, imported, skipped, errors, items) {
    var parts = [];
    for (var i = 0; i < errors.length; i++) {
        parts.push("\"" + escapeJsonString(errors[i]) + "\"");
    }
    var itemParts = [];
    if (items && items.length > 0) {
        for (var j = 0; j < items.length; j++) {
            var it = items[j];
            itemParts.push("{\"index\":" + it.index + ",\"success\":" + (it.success ? "true" : "false") + (it.retryDocumentId ? ",\"retryDocumentId\":" + it.retryDocumentId : "") + (it.error ? ",\"error\":\"" + escapeJsonString(it.error) + "\"" : "") + "}");
        }
    }
    return "{\"requested\":" + requested + ",\"imported\":" + imported + ",\"skipped\":" + skipped + ",\"errors\":[" + parts.join(",") + "],\"items\":[" + itemParts.join(",") + "]}";
}

function cleanLayerName(path, customLayerName, index) {
    if (customLayerName && typeof customLayerName === "string" && customLayerName.length > 0) {
        var clean = customLayerName.replace(/\.[a-zA-Z0-9]+$/, "");
        clean = clean.replace(/_[a-z0-9]{7,12}$/i, "");
        if (clean && clean.length > 0) return clean;
    }
    try {
        var f = new File(path);
        var rawName = decodeURI(f.name).replace(/\.[^\.]+$/, "");
        var stripped = rawName.replace(/_[a-z0-9]{7,12}$/i, "");
        if (stripped && stripped.length > 0) return stripped;
        return rawName || ("Kaguya Image " + (index || 1));
    } catch (e) {
        return "Kaguya Image " + (index || 1);
    }
}

function getItemPath(item) {
    if (!item) return "";
    return typeof item === "string" ? item : (item.path || "");
}

function getItemLayerName(item, index) {
    if (!item) return "Kaguya Image " + (index || 1);
    var p = getItemPath(item);
    var l = (typeof item === "object" && item.layerName) ? item.layerName : "";
    return cleanLayerName(p, l, index);
}

function getUnitPixels(val) {
    if (val === null || val === undefined) return 0;
    if (typeof val === "number") return val;
    try {
        if (typeof val.as === "function") return Number(val.as("px"));
    } catch (e) {}
    try {
        if (val.value !== undefined) return Number(val.value);
    } catch (e2) {}
    var s = String(val);
    var n = parseFloat(s);
    return isNaN(n) ? 0 : n;
}

function getSmartObjectTransformBounds(layer) {
    try {
        var ref = new ActionReference();
        if (layer && layer.id !== undefined) {
            ref.putIdentifier(c2t("Lyr "), layer.id);
        } else {
            ref.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("Trgt"));
        }
        var desc = executeActionGet(ref);
        var keySoMore = s2t("smartObjectMore");
        if (!desc.hasKey(keySoMore)) return null;
        var soMore = desc.getObjectValue(keySoMore);
        var keyTransform = s2t("transform");
        if (!soMore.hasKey(keyTransform)) return null;
        var list = soMore.getList(keyTransform);
        if (!list || list.count < 8) return null;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (var i = 0; i < list.count; i += 2) {
            var px = list.getDouble(i);
            var py = list.getDouble(i + 1);
            if (px < minX) minX = px;
            if (py < minY) minY = py;
            if (px > maxX) maxX = px;
            if (py > maxY) maxY = py;
        }
        if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return null;
        var w = maxX - minX;
        var h = maxY - minY;
        if (w <= 0 || h <= 0) return null;
        return {
            left: minX,
            top: minY,
            right: maxX,
            bottom: maxY,
            width: w,
            height: h,
            centerX: (minX + maxX) / 2,
            centerY: (minY + maxY) / 2
        };
    } catch (e) {
        return null;
    }
}

function alignLayerToCanvasCenter(layer, targetDoc) {
    if (!layer || !targetDoc) return;
    try {
        app.activeDocument = targetDoc;
        targetDoc.activeLayer = layer;

        // 1. 全选整个画布（创建与画布尺寸 100% 吻合的选区）
        var descSelectAll = new ActionDescriptor();
        var refChnl = new ActionReference();
        refChnl.putProperty(c2t("Chnl"), s2t("selection"));
        descSelectAll.putReference(c2t("null"), refChnl);
        descSelectAll.putEnumerated(s2t("to"), c2t("Ordn"), c2t("Al  "));
        executeAction(s2t("set"), descSelectAll, DialogModes.NO);

        // 2. 将当前活动图层与选区垂直居中对齐 (ADSCentersVertical)
        var descV = new ActionDescriptor();
        var refV = new ActionReference();
        refV.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("Trgt"));
        descV.putReference(c2t("null"), refV);
        descV.putEnumerated(s2t("using"), s2t("alignDistributeSelector"), s2t("ADSCentersVertical"));
        executeAction(s2t("align"), descV, DialogModes.NO);

        // 3. 将当前活动图层与选区水平居中对齐 (ADSCentersHorizontal)
        var descH = new ActionDescriptor();
        var refH = new ActionReference();
        refH.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("Trgt"));
        descH.putReference(c2t("null"), refH);
        descH.putEnumerated(s2t("using"), s2t("alignDistributeSelector"), s2t("ADSCentersHorizontal"));
        executeAction(s2t("align"), descH, DialogModes.NO);

        // 4. 取消选区
        var descDeselect = new ActionDescriptor();
        var refDesel = new ActionReference();
        refDesel.putProperty(c2t("Chnl"), s2t("selection"));
        descDeselect.putReference(c2t("null"), refDesel);
        descDeselect.putEnumerated(s2t("to"), c2t("Ordn"), c2t("None"));
        executeAction(s2t("set"), descDeselect, DialogModes.NO);
    } catch (alignErr) {
        // 几何数学平移兜底
        try {
            var b = layer.bounds;
            var left = getUnitPixels(b[0]);
            var top = getUnitPixels(b[1]);
            var right = getUnitPixels(b[2]);
            var bottom = getUnitPixels(b[3]);
            var docW = getUnitPixels(targetDoc.width);
            var docH = getUnitPixels(targetDoc.height);
            var centerX = (left + right) / 2;
            var centerY = (top + bottom) / 2;
            var dx = (docW / 2) - centerX;
            var dy = (docH / 2) - centerY;
            if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
                layer.translate(dx, dy);
            }
        } catch (mathErr) {}
    }
}

function ensureTargetDocument(validItem) {
    if (app.documents.length > 0) return app.activeDocument;
    
    var targetDoc = app.open(new File(validItem.path));
    
    try {
        app.activeDocument = targetDoc;
        executeAction(s2t("newPlacedLayer"), undefined, DialogModes.NO);
    } catch (e) {}
    
    try {
        targetDoc.activeLayer.name = validItem.layerName;
    } catch (e) {}

    return targetDoc;
}

function centerAndFitLayer(layer, targetDoc, docW, docH) {
    try {
        app.activeDocument = targetDoc;
        targetDoc.activeLayer = layer;

        var b = layer.bounds;
        var left = getUnitPixels(b[0]);
        var top = getUnitPixels(b[1]);
        var right = getUnitPixels(b[2]);
        var bottom = getUnitPixels(b[3]);
        var layerW = Math.max(1, right - left);
        var layerH = Math.max(1, bottom - top);

        var soBox = getSmartObjectTransformBounds(layer);
        if (soBox && soBox.width >= layerW - 2 && soBox.height >= layerH - 2) {
            var scale = Math.max(docW / soBox.width, docH / soBox.height);
            if (isFinite(scale) && scale > 0 && Math.abs(scale - 1) > 0.005) {
                layer.resize(scale * 100, scale * 100, AnchorPosition.MIDDLECENTER);
            }
            var soAfter = getSmartObjectTransformBounds(layer);
            if (soAfter) {
                var dx = (docW / 2) - soAfter.centerX;
                var dy = (docH / 2) - soAfter.centerY;
                if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
                    layer.translate(dx, dy);
                }
            } else {
                alignLayerToCanvasCenter(layer, targetDoc);
            }
            return;
        }

        var fallbackScale = Math.max(docW / layerW, docH / layerH);
        if (isFinite(fallbackScale) && fallbackScale > 0 && Math.abs(fallbackScale - 1) > 0.005) {
            layer.resize(fallbackScale * 100, fallbackScale * 100, AnchorPosition.MIDDLECENTER);
        }

        // 强制执行高可靠画布居中对齐
        alignLayerToCanvasCenter(layer, targetDoc);
    } catch (e) {
        alignLayerToCanvasCenter(layer, targetDoc);
    }
}

// 放置成功后仍可能在改名或调整尺寸时抛错。无法确认没有新增图层时不允许重放。
function layerStamp(doc) {
    try {
        if (!doc.id || !doc.activeLayer.id) return "";
        return [doc.id, doc.activeLayer.id, doc.layers.length, doc.historyStates.length].join(":");
    } catch (e) { return ""; }
}

function placeSmartObject(path, targetDoc, layerName, docW, docH, attempt) {
    app.activeDocument = targetDoc;
    var desc = new ActionDescriptor();
    desc.putPath(c2t("null"), new File(path));
    desc.putEnumerated(c2t("FTcs"), c2t("QCSt"), c2t("Qcsa"));
    var offset = new ActionDescriptor();
    offset.putUnitDouble(c2t("Hrzn"), c2t("#Pxl"), 0);
    offset.putUnitDouble(c2t("Vrtc"), c2t("#Pxl"), 0);
    desc.putObject(c2t("Ofst"), c2t("Ofst"), offset);
    executeAction(c2t("Plc "), desc, DialogModes.NO);
    attempt.placed = true;
    var layer = targetDoc.activeLayer;
    layer.name = layerName;
    centerAndFitLayer(layer, targetDoc, docW, docH);
    return layer;
}

function importAsSmartObject(path, targetDoc, layerName, docW, docH, attempt) {
    try {
        return placeSmartObject(path, targetDoc, layerName, docW, docH, attempt);
    } catch (placeErr) {
        if (isAborted() || attempt.placed || !attempt.before || layerStamp(targetDoc) !== attempt.before) throw placeErr;
        var sourceDoc = app.open(new File(path));
        try {
            if (isAborted()) throw placeErr;
            app.activeDocument = sourceDoc;
            sourceDoc.activeLayer.duplicate(targetDoc, ElementPlacement.PLACEATBEGINNING);
            attempt.placed = true;
        } finally {
            try { sourceDoc.close(SaveOptions.DONOTSAVECHANGES); } catch (closeErr) {}
        }
        app.activeDocument = targetDoc;
        try { executeAction(s2t("newPlacedLayer"), undefined, DialogModes.NO); } catch (e) {}
        var layer = targetDoc.activeLayer;
        layer.name = layerName;
        centerAndFitLayer(layer, targetDoc, docW, docH);
        return layer;
    }
}

var savedDialogs = app.displayDialogs;
var savedRulerUnits = app.preferences.rulerUnits;
try {
    app.displayDialogs = DialogModes.NO;

    var validPaths = [];
    for (var i = 0; i < filePaths.length; i++) {
        var rawItm = filePaths[i];
        var itemPath = getItemPath(rawItm);
        if (fileExists(itemPath)) {
            validPaths.push({
                index: i,
                path: itemPath,
                retryDocumentId: Number(rawItm.retryDocumentId) || 0,
                layerName: getItemLayerName(rawItm, i + 1)
            });
        }
    }

    if (isAborted()) {
        v = "aborted:" + buildResultJson(filePaths.length, 0, filePaths.length, [], []);
        writeResult(resultPath, v);
    } else if (validPaths.length === 0) {
        writeResult(resultPath, "error:No importable image files were found.");
    } else {
        app.preferences.rulerUnits = Units.PIXELS;

        var imported = 0;
        var skipped = 0;
        var errors = [];
        var items = [];
        var importedLayers = [];
        var isNewDoc = (app.documents.length === 0);
        for (var index = 0; index < validPaths.length; index++) {
            var expected = validPaths[index].retryDocumentId;
            if (expected && (isNewDoc || Number(app.activeDocument.id) !== expected)) {
                throw new Error("原 Photoshop 文档已关闭或切换，已停止补导。");
            }
        }
        var targetDoc = ensureTargetDocument(validPaths[0]);

        var docW = Math.max(1, getUnitPixels(targetDoc.width));
        var docH = Math.max(1, getUnitPixels(targetDoc.height));

        var startIndex = 0;
        if (isNewDoc) {
            importedLayers.push(targetDoc.activeLayer);
            imported++;
            items.push({ index: validPaths[0].index, success: true });
            startIndex = 1;
        }

        var wasAborted = false;
        var hasRetry = false;
        var batchStarted = false;
        var runBatchImport = function() {
            batchStarted = true;
            for (var j = startIndex; j < validPaths.length; j++) {
                if (isAborted()) {
                    wasAborted = true;
                    break;
                }
                var curItem = validPaths[j];
                var attempt = { before: layerStamp(targetDoc), placed: false };
                try {
                    var layer = importAsSmartObject(curItem.path, targetDoc, curItem.layerName, docW, docH, attempt);
                    importedLayers.push(layer);
                    imported++;
                    items.push({ index: curItem.index, success: true });
                } catch (itemErr) {
                    skipped++;
                    errors.push("Image " + (curItem.index + 1) + ": " + itemErr.message);
                    var retryId = !attempt.placed && attempt.before && attempt.before === layerStamp(targetDoc) ? Number(targetDoc.id) : 0;
                    if (retryId) hasRetry = true;
                    items.push({ index: curItem.index, success: false, error: itemErr.message, retryDocumentId: retryId });
                }
            }

            if (importedLayers.length > 1) {
                try {
                    app.activeDocument = targetDoc;
                    var descDeselect = new ActionDescriptor();
                    var refDeselect = new ActionReference();
                    refDeselect.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("None"));
                    descDeselect.putReference(c2t("null"), refDeselect);
                    executeAction(c2t("slct"), descDeselect, DialogModes.NO);

                    for (var k = 0; k < importedLayers.length; k++) {
                        try {
                            var refSelect = new ActionReference();
                            refSelect.putIdentifier(c2t("Lyr "), importedLayers[k].id);
                            var descSelect = new ActionDescriptor();
                            descSelect.putReference(c2t("null"), refSelect);
                            descSelect.putEnumerated(c2t("slct"), c2t("selectionModifier"), k === 0 ? c2t("Al  ") : c2t("Add "));
                            executeAction(c2t("slct"), descSelect, DialogModes.NO);
                        } catch (selErr) {}
                    }
                } catch (selAllErr) {}
            }
        };

        try {
            $.global.kaguyaRunBatchImport = runBatchImport;
            targetDoc.suspendHistory("导入画布图片", "kaguyaRunBatchImport()");
        } catch (suspendErr) {
            if (batchStarted) throw suspendErr;
            runBatchImport();
        } finally {
            try { delete $.global.kaguyaRunBatchImport; } catch (cleanErr) {}
        }


        if (wasAborted || (imported < filePaths.length && isAborted())) {
            v = "aborted:" + buildResultJson(filePaths.length, imported, filePaths.length - imported, errors, items);
            writeResult(resultPath, v);
        } else if (imported === 0 && errors.length > 0 && !hasRetry) {
            writeResult(resultPath, "error:" + errors.join("；"));
        } else {
            v = "success:" + buildResultJson(filePaths.length, imported, filePaths.length - imported, errors, items);
            writeResult(resultPath, v);
        }
    }
} catch (e) {
    writeResult(resultPath, "error:" + e.message);
} finally {
    app.preferences.rulerUnits = savedRulerUnits;
    app.displayDialogs = savedDialogs;
}

v;
