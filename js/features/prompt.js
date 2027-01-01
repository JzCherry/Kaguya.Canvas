function renderInlineMarkdown(text = '') {
            let html = escapeHtml(text);
            html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
            html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
            html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
            html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
            html = html.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
            html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|data:image\/[^\s)]+|blob:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
            return html;
        }

        function renderMarkdownTextBlock(text = '') {
            const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
            let html = '';
            let paragraph = [];
            let listType = '';
            let inCode = false;
            let codeLines = [];

            const flushParagraph = () => {
                if (!paragraph.length) return;
                html += `<p>${paragraph.map(line => renderInlineMarkdown(line)).join('<br>')}</p>`;
                paragraph = [];
            };
            const flushList = () => {
                if (!listType) return;
                html += `</${listType}>`;
                listType = '';
            };
            const openList = (type) => {
                if (listType === type) return;
                flushList();
                listType = type;
                html += `<${type}>`;
            };

            lines.forEach(line => {
                if (/^\s*```/.test(line)) {
                    if (inCode) {
                        html += `<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`;
                        codeLines = [];
                        inCode = false;
                    } else {
                        flushParagraph();
                        flushList();
                        inCode = true;
                    }
                    return;
                }

                if (inCode) {
                    codeLines.push(line);
                    return;
                }

                if (!line.trim()) {
                    flushParagraph();
                    flushList();
                    return;
                }

                const heading = line.match(/^(#{1,4})\s+(.+)$/);
                if (heading) {
                    flushParagraph();
                    flushList();
                    const level = heading[1].length;
                    html += `<h${level}>${renderInlineMarkdown(heading[2].trim())}</h${level}>`;
                    return;
                }

                const quote = line.match(/^>\s?(.+)$/);
                if (quote) {
                    flushParagraph();
                    flushList();
                    html += `<blockquote>${renderInlineMarkdown(quote[1].trim())}</blockquote>`;
                    return;
                }

                const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
                if (unordered) {
                    flushParagraph();
                    openList('ul');
                    html += `<li>${renderInlineMarkdown(unordered[1].trim())}</li>`;
                    return;
                }

                const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
                if (ordered) {
                    flushParagraph();
                    openList('ol');
                    html += `<li>${renderInlineMarkdown(ordered[1].trim())}</li>`;
                    return;
                }

                flushList();
                paragraph.push(line);
            });

            if (inCode) html += `<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`;
            flushParagraph();
            flushList();
            return `<div class="chat-bubble-md">${html || `<p>${renderInlineMarkdown(text)}</p>`}</div>`;
        }

        function renderChatMessageContent(content = '') {
            const normalized = getPromptDisplayText(normalizeLegacyPromptRefs(content));
            const imageRegex = /!\[([^\]]*)\]\(([^)\n]+)\)/g;
            let html = '';
            let lastIndex = 0;
            let match;

            while ((match = imageRegex.exec(normalized)) !== null) {
                const textPart = normalized.slice(lastIndex, match.index).trim();
                if (textPart) {
                    html += renderMarkdownTextBlock(textPart);
                }
                const imageUrl = match[2].trim();
                html += `<div class="chat-bubble-media"><img class="chat-bubble-image" src="${escapeHtml(imageUrl)}" draggable="false" data-chat-image-url="${escapeHtml(imageUrl)}" alt="对话图片"></div>`;
                lastIndex = imageRegex.lastIndex;
            }

            const tail = normalized.slice(lastIndex).trim();
            if (tail) {
                html += renderMarkdownTextBlock(tail);
            }

            return html || renderMarkdownTextBlock(normalized);
        }

        function normalizeLegacyPromptRefs(prompt = '') {
            return String(prompt).replace(/(^|[\s\u3000])@(\d+)(?=$|[\s\u3000,，。！？!?;；:：])/g, (match, prefix, num) => `${prefix}[[REF:${num}]]`);
        }

        function getPromptDisplayText(prompt = '') {
            return String(prompt).replace(/\[\[REF:(\d+)\]\]/g, (_, num) => `\u56FE${num}`);
        }

        function createPromptRefTokenElement(refIndex) {
            const token = document.createElement('span');
            token.className = 'prompt-ref-token';
            token.contentEditable = 'false';
            token.dataset.refIndex = String(refIndex);
            token.dataset.refToken = `[[REF:${refIndex + 1}]]`;

            const label = document.createElement('span');
            label.className = 'prompt-ref-label';
            label.textContent = `\u56FE${refIndex + 1}`;

            const del = document.createElement('span');
            del.className = 'prompt-ref-del';
            del.textContent = '\u00D7';
            del.title = '\u5220\u9664\u5F15\u7528';
            del.dataset.action = 'delete-ref';
            label.appendChild(del);

            token.appendChild(label);

            return token;
        }

        function renderPromptRichText(prompt = '') {
            const cleanPrompt = String(prompt || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            const normalized = normalizeLegacyPromptRefs(cleanPrompt);
            const tokenRegex = /\[\[REF:(\d+)\]\]/g;
            let html = '';
            let lastIndex = 0;
            let match;

            while ((match = tokenRegex.exec(normalized)) !== null) {
                html += escapeHtml(normalized.slice(lastIndex, match.index)).replace(/\n/g, '<br>');
                const refNumber = parseInt(match[1], 10);
                const refIndex = Math.max(0, refNumber - 1);
                html += createPromptRefTokenElement(refIndex).outerHTML;
                lastIndex = tokenRegex.lastIndex;
            }

            html += escapeHtml(normalized.slice(lastIndex)).replace(/\n/g, '<br>');
            return html;
        }

        function serializePromptRichText(root) {
            const walk = (node) => {
                let out = '';
                const children = Array.from(node.childNodes).filter(child => {
                    return !(child.nodeType === Node.ELEMENT_NODE && child.classList.contains('prompt-enter-generate-hint'));
                });
                children.forEach((child, index) => {
                    if (child.nodeType === Node.TEXT_NODE) {
                        out += child.nodeValue || '';
                        return;
                    }
                    if (child.nodeType !== Node.ELEMENT_NODE) return;
                    if (child.classList.contains('prompt-ref-token')) {
                        out += child.dataset.refToken || '';
                        return;
                    }
                    if (child.tagName === 'BR') {
                        const isParentBlock = (node === root || /^(DIV|P|H[1-6]|LI|OL|UL|BLOCKQUOTE|PRE)$/i.test(node.tagName));
                        let isTrailing = false;
                        if (isParentBlock) {
                            isTrailing = true;
                            for (let i = index + 1; i < children.length; i++) {
                                const next = children[i];
                                if (next.nodeType === Node.ELEMENT_NODE) {
                                    isTrailing = false;
                                    break;
                                } else if (next.nodeType === Node.TEXT_NODE) {
                                    const val = (next.nodeValue || '').replace(/\u200B/g, '').trim();
                                    if (val !== '') {
                                        isTrailing = false;
                                        break;
                                    }
                                }
                            }
                        }
                        if (isTrailing) {
                            return;
                        }
                        out += '\n';
                        return;
                    }
                    out += walk(child);
                    if ((child.tagName === 'DIV' || child.tagName === 'P') && index < children.length - 1) {
                        out += '\n';
                    }
                });
                return out;
            };
            return walk(root).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\u00A0/g, ' ').replace(/\u200B/g, '').replace(/\n{3,}/g, '\n\n');
        }

        function syncAIPromptEditorToNode(nodeId) {
            const node = state.nodes.find(n => n.id === nodeId && n.type === 'ai');
            const editor = getRichRefEditor(nodeId);
            if (!node || !editor) return '';
            hideRichEditorEnterHint(editor);
            node.prompt = serializePromptRichText(editor);
            return node.prompt;
        }

        function getRichEditorCaretLineText(editor) {
            if (!editor) return null;
            const selection = window.getSelection();
            if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return null;
            const range = selection.getRangeAt(0);
            if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return null;

            const beforeRange = document.createRange();
            beforeRange.setStart(editor, 0);
            beforeRange.setEnd(range.startContainer, range.startOffset);
            const beforeText = serializePromptRichText(beforeRange.cloneContents());

            const afterRange = document.createRange();
            afterRange.setStart(range.endContainer, range.endOffset);
            afterRange.setEnd(editor, editor.childNodes.length);
            const afterText = serializePromptRichText(afterRange.cloneContents());

            const beforeLine = beforeText.split('\n').pop() || '';
            const afterLine = afterText.split('\n')[0] || '';
            return beforeLine + afterLine;
        }

        function isRichEditorCaretOnEmptyLine(editor) {
            const lineText = getRichEditorCaretLineText(editor);
            return lineText !== null && lineText.replace(/\u00A0/g, ' ').trim() === '';
        }

        function getRichEditorCaretRelativeRect(editor) {
            if (!editor) return null;
            if (editor.isComposing || editor._isComposing) return null;
            const selection = window.getSelection();
            if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return null;
            const range = selection.getRangeAt(0);
            if (!editor.contains(range.startContainer)) return null;

            let rect = range.getClientRects()[0] || range.getBoundingClientRect();
            const editorRect = editor.getBoundingClientRect();
            const computedStyle = window.getComputedStyle(editor);
            const defaultLineHeight = parseFloat(computedStyle.lineHeight) || 20;

            // 安全获取光标坐标：绝不在打字或未确定位置时清空全局 Selection 或插入临时节点，防止打断输入法光标锚点
            if (!rect || (!rect.width && !rect.height)) {
                const containerEl = range.startContainer.nodeType === Node.ELEMENT_NODE
                    ? range.startContainer
                    : range.startContainer.parentElement;
                if (containerEl && editor.contains(containerEl)) {
                    const cRect = containerEl.getBoundingClientRect();
                    return {
                        left: Math.max(8, cRect.left - editorRect.left + editor.scrollLeft),
                        top: Math.max(6, cRect.top - editorRect.top + editor.scrollTop),
                        height: cRect.height || defaultLineHeight
                    };
                }
                return {
                    left: 8 + editor.scrollLeft,
                    top: 6 + editor.scrollTop,
                    height: defaultLineHeight
                };
            }
            return {
                left: rect.left - editorRect.left + editor.scrollLeft,
                top: rect.top - editorRect.top + editor.scrollTop,
                height: rect.height || defaultLineHeight
            };
        }

        function getRichEditorMeaningfulText(editor) {
            return editor ? serializePromptRichText(editor).replace(/\u00A0/g, ' ').trim() : '';
        }

        function hideRichEditorEnterHint(editor) {
            if (!editor) return;
            const parent = editor.parentElement;
            if (parent) {
                const hint = parent.querySelector(':scope > .prompt-enter-generate-hint');
                if (hint) hint.remove();
            }
            const innerHint = editor.querySelector('.prompt-enter-generate-hint');
            if (innerHint) innerHint.remove();
            editor.classList.remove('has-enter-generate-hint');
        }

        function shouldShowRichEditorEnterHint(editor) {
            if (!editor || !window.appSettings || window.appSettings.blankLineEnterGenerate === false) return false;
            if (editor.isComposing || editor._isComposing) return false;
            if (document.activeElement !== editor) return false;
            if (!getRichEditorMeaningfulText(editor)) return false;
            return isRichEditorCaretOnEmptyLine(editor);
        }

        function updateRichEditorEnterHint(editor) {
            if (!editor) return;
            if (!shouldShowRichEditorEnterHint(editor)) {
                hideRichEditorEnterHint(editor);
                return;
            }
            const pos = getRichEditorCaretRelativeRect(editor);
            if (!pos) {
                hideRichEditorEnterHint(editor);
                return;
            }
            const parent = editor.parentElement;
            if (!parent) return;

            let hint = parent.querySelector(':scope > .prompt-enter-generate-hint');
            if (!hint) {
                hint = document.createElement('span');
                hint.className = 'prompt-enter-generate-hint';
                hint.contentEditable = 'false';
                hint.textContent = '再次回车即可生成';
                parent.appendChild(hint);
            }
            hint.style.left = `${Math.max(8, editor.offsetLeft + pos.left + 2)}px`;
            hint.style.top = `${Math.max(6, editor.offsetTop + pos.top + Math.max(0, (pos.height - 18) / 2))}px`;
            hint.style.zIndex = '30';
            editor.classList.add('has-enter-generate-hint');
        }

        function shouldGenerateFromBlankLine(editor) {
            return !!(editor && window.appSettings && window.appSettings.blankLineEnterGenerate !== false && getRichEditorMeaningfulText(editor) && isRichEditorCaretOnEmptyLine(editor));
        }

        function ensureEditorFocused(editor) {
            if (!editor) return;
            if (document.activeElement !== editor) {
                try { editor.focus({ preventScroll: true }); }
                catch (e) { editor.focus(); }
            }
        }

        function getRefTokenParent(node) {
            if (!node) return null;
            const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
            return el && el.closest ? el.closest('.prompt-ref-token') : null;
        }

        function resolvePromptTargetRange(editor) {
            if (!editor) return null;
            const selection = window.getSelection();
            let range = null;
            if (selection && selection.rangeCount > 0) {
                const currentRange = selection.getRangeAt(0);
                if (editor.contains(currentRange.startContainer) && editor.contains(currentRange.endContainer)) {
                    range = currentRange.cloneRange();
                }
            }
            if (!range && editor._savedRange) {
                if (editor.contains(editor._savedRange.startContainer) && editor.contains(editor._savedRange.endContainer)) {
                    range = editor._savedRange.cloneRange();
                }
            }
            if (!range) {
                range = document.createRange();
                range.selectNodeContents(editor);
                range.collapse(false);
            }

            // 保护：若光标落在不可编辑的参考图胶囊标签内部，将其折叠至标签之后
            const tokenAtStart = getRefTokenParent(range.startContainer);
            if (tokenAtStart) {
                range.setStartAfter(tokenAtStart);
                range.collapse(true);
            }
            return range;
        }

        function focusAndApplyPromptRange(editor, range) {
            if (!editor) return;
            ensureEditorFocused(editor);
            if (!range) return;
            const selection = window.getSelection();
            if (selection) {
                selection.removeAllRanges();
                selection.addRange(range);
            }
            editor._savedRange = range.cloneRange();
        }

        function insertNodesAtPromptCursor(editor, nodes) {
            if (!editor || !nodes || nodes.length === 0) return;
            const range = resolvePromptTargetRange(editor);
            focusAndApplyPromptRange(editor, range);
            const selection = window.getSelection();

            try {
                range.deleteContents();
            } catch (e) {}

            // 使用 DocumentFragment 一次性批量插入所有节点，杜绝在循环中向 TextNode 重复 insertNode 引发的 HierarchyRequestError
            const fragment = document.createDocumentFragment();
            let lastInsertedNode = null;
            nodes.forEach(node => {
                fragment.appendChild(node);
                lastInsertedNode = node;
            });

            try {
                range.insertNode(fragment);
            } catch (e) {
                editor.appendChild(fragment);
                lastInsertedNode = editor.lastChild;
            }

            // 安全将光标重新定位到插入内容的紧随末尾
            const newRange = document.createRange();
            if (lastInsertedNode) {
                if (lastInsertedNode.nodeType === Node.TEXT_NODE) {
                    newRange.setStart(lastInsertedNode, lastInsertedNode.nodeValue.length);
                } else {
                    newRange.setStartAfter(lastInsertedNode);
                }
            } else {
                newRange.selectNodeContents(editor);
            }
            newRange.collapse(true);

            if (selection) {
                selection.removeAllRanges();
                selection.addRange(newRange);
            }
            editor._savedRange = newRange.cloneRange();
        }

        function getClipboardPlainText(event) {
            const data = event?.clipboardData || window.clipboardData;
            if (!data) return '';

            let text = '';
            try {
                text = data.getData?.('text/plain') || data.getData?.('text') || data.getData?.('Text') || '';
            } catch (e) {}
            if (text) return text;

            try {
                const htmlText = data.getData?.('text/html') || '';
                if (htmlText) {
                    const scratch = document.createElement('div');
                    scratch.innerHTML = htmlText;
                    text = scratch.innerText || scratch.textContent || '';
                    if (text) return text;
                }
            } catch (e) {}

            return '';
        }

        async function handleRichEditorPaste(event, nodeId) {
            const editor = event.currentTarget || (event.target && event.target.closest && event.target.closest('.rich-ref-editor')) || getRichRefEditor(nodeId);
            if (!editor) return;

            // 同步拦截默认富文本/图片粘贴，防止浏览器将 <img> 或富文本 HTML 直接插入提示词编辑器
            event.preventDefault();
            savePromptSelection(editor);

            const text = getClipboardPlainText(event);
            const clipboardImage = typeof window.prepareClipboardImagePaste === 'function'
                ? window.prepareClipboardImagePaste(event, { replaceSelected: false })
                : null;

            if (clipboardImage && (clipboardImage.hasSyncImages || clipboardImage.sawEmptyWebImage) && !text.trim()) {
                if (document.activeElement === editor) editor.blur();
                await clipboardImage.importImages();
                return;
            }

            if (text) {
                insertPlainTextIntoRichEditor(editor, text);
                return;
            }

            if (clipboardImage) {
                const nativeResult = await clipboardImage.importImages();
                if (nativeResult?.handled) {
                    if (document.activeElement === editor) editor.blur();
                    return;
                }
            }

            let fallbackText = '';
            if (navigator.clipboard?.readText) {
                try { fallbackText = await navigator.clipboard.readText(); }
                catch (e) {}
                // 读取期间可能已切页或重建节点。旧编辑器不能给当前画布写入撤销记录。
                if (!editor.isConnected) return;
            }
            if (fallbackText) {
                insertPlainTextIntoRichEditor(editor, fallbackText);
            }
        }

        function savePromptSelection(editor) {
            if (!editor) return;
            if (editor._isComposing || editor.isComposing) return;
            const selection = window.getSelection();
            if (!selection || selection.rangeCount === 0) return;
            const range = selection.getRangeAt(0);
            if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return;
            editor._savedRange = range.cloneRange();
        }

        function ensureEditorCaretValid(editor) {
            if (!editor) return;
            if (editor._isComposing || editor.isComposing) return;
            const selection = window.getSelection();
            if (!selection) return;
            if (selection.rangeCount > 0) {
                const range = selection.getRangeAt(0);
                if (editor.contains(range.startContainer) && editor.contains(range.endContainer)) {
                    return;
                }
            }
            try {
                const range = document.createRange();
                if (editor.firstChild) {
                    range.setStart(editor.firstChild, 0);
                    range.collapse(true);
                } else {
                    range.selectNodeContents(editor);
                    range.collapse(true);
                }
                selection.removeAllRanges();
                selection.addRange(range);
                editor._savedRange = range.cloneRange();
            } catch (e) {}
        }

        function placeEditorCaretAtEnd(editor) {
            if (!editor) return;
            editor.focus();
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            const selection = window.getSelection();
            if (selection) {
                selection.removeAllRanges();
                selection.addRange(range);
            }
            editor._savedRange = range.cloneRange();
        }

        function getRichRefEditor(nodeId) {
            const el = document.getElementById(nodeId);
            return el ? (el.querySelector('.rich-ref-editor') || el.querySelector('.node-ai-prompt')) : null;
        }

        function setRichEditorContent(editor, serializedValue = '', _refImages = [], focusAtEnd = false) {
            if (!editor) return;
            editor.innerHTML = renderPromptRichText(serializedValue);
            cleanEditorEmptyArtifacts(editor);
            if (focusAtEnd) placeEditorCaretAtEnd(editor);
        }

        // 在首次等待前拍下发送内容。稍后只提交这次编辑，保留等待期间的新输入。
        function captureChatDraft(node, explicit) {
            const editor = document.getElementById('chat-input-' + node.id);
            if (!editor && !explicit) return null;
            const text = editor ? serializePromptRichText(editor) : node.chatDraft || '';
            if (editor) window.updateCanvasTextEdit(editor, node.id, 'chatDraft', text);
            return { text, flush() { if (editor) window.flushCanvasTextEdit(editor); } };
        }

        function setChatDraft(nodeId, value, focusAtEnd = true) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node) return;
            const nextDraft = normalizeLegacyPromptRefs(value || '');
            const editor = document.getElementById(`chat-input-${nodeId}`);
            if (editor) {
                window.updateCanvasTextEdit(editor, nodeId, 'chatDraft', nextDraft);
                setRichEditorContent(editor, nextDraft, node.orderedRefImages || [], focusAtEnd);
            } else if (node.chatDraft !== nextDraft) {
                node.chatDraft = nextDraft;
                markNodeDirty(nodeId);
                commitCanvasEdit({ changedNodeIds: [nodeId] }, { node });
            }
        }

        // 插入文本到输入框的指定位置
        function insertTextAtCursor(nodeId, textToInsert) {
            const editor = getRichRefEditor(nodeId);
            if(!editor) return;

            insertPlainTextIntoRichEditor(editor, textToInsert);
        }

        function parsePasteTextToNodes(textToInsert, refImages = []) {
            const regex = /\[\[REF:([1-9])\]\]|图([1-9])|@([1-9])/g;
            const nodes = [];
            let lastIndex = 0;
            let match;

            const pushTextWithBreaks = (text) => {
                if (!text) return;
                const lines = text.split(/\r\n|\r|\n/);
                lines.forEach((line, idx) => {
                    if (line) nodes.push(document.createTextNode(line));
                    if (idx < lines.length - 1) {
                        nodes.push(document.createElement('br'));
                    }
                });
            };

            while ((match = regex.exec(textToInsert)) !== null) {
                const refNumStr = match[1] || match[2] || match[3];
                const refNumber = parseInt(refNumStr, 10);
                const refIndex = refNumber - 1;

                const isSystemTag = !!match[1];
                const isAtTag = !!match[3];
                const isValidIndex = refIndex < refImages.length;

                if (isSystemTag || isAtTag || isValidIndex) {
                    const textPart = textToInsert.slice(lastIndex, match.index);
                    pushTextWithBreaks(textPart);

                    nodes.push(createPromptRefTokenElement(refIndex));

                    lastIndex = regex.lastIndex;
                }
            }

            const tail = textToInsert.slice(lastIndex);
            if (tail) {
                pushTextWithBreaks(tail);
            } else if (nodes.length > 0) {
                nodes.push(document.createTextNode('\u200B'));
            }

            if (nodes.length === 0) {
                pushTextWithBreaks(textToInsert);
            }

            return nodes.length > 0 ? nodes : [document.createTextNode(textToInsert)];
        }

        function cleanEditorEmptyArtifacts(editor) {
            if (!editor) return;
            const text = (editor.textContent || '').replace(/[\u200B\u00A0\s]/g, '');
            const hasTokens = !!editor.querySelector('.prompt-ref-token');
            const hasImages = !!editor.querySelector('img');
            const isEmpty = !text && !hasTokens && !hasImages;
            editor.classList.toggle('is-empty', isEmpty);
            if (isEmpty) {
                const hint = editor.querySelector('.prompt-enter-generate-hint');
                if (hint) hint.remove();
                if (editor.innerHTML !== '') {
                    editor.innerHTML = '';
                }
            } else {
                editor.classList.remove('is-empty');
            }
        }

        function handleRichEditorBackspace(event, editor) {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return false;
            const range = sel.getRangeAt(0);
            if (!editor.contains(range.commonAncestorContainer)) return false;

            if (!range.collapsed) {
                const hasToken = editor.querySelector('.prompt-ref-token') && (
                    range.cloneContents().querySelector('.prompt-ref-token') ||
                    (range.startContainer.nodeType === Node.ELEMENT_NODE && range.startContainer.classList?.contains('prompt-ref-token')) ||
                    (range.endContainer.nodeType === Node.ELEMENT_NODE && range.endContainer.classList?.contains('prompt-ref-token'))
                );
                if (hasToken) {
                    event.preventDefault();
                    range.deleteContents();
                    cleanEditorEmptyArtifacts(editor);
                    savePromptSelection(editor);
                    editor.dispatchEvent(new Event('input', { bubbles: true }));
                    return true;
                }
                return false;
            }

            let container = range.startContainer;
            let offset = range.startOffset;
            let targetToken = null;
            let textNodeToClean = null;

            if (container.nodeType === Node.TEXT_NODE) {
                const textBefore = container.nodeValue.slice(0, offset);
                if (textBefore.replace(/\u200B/g, '').length > 0) {
                    return false;
                }
                let prev = container.previousSibling;
                while (prev && prev.nodeType === Node.TEXT_NODE && prev.nodeValue.replace(/\u200B/g, '') === '') {
                    prev = prev.previousSibling;
                }
                if (prev && prev.nodeType === Node.ELEMENT_NODE && prev.classList.contains('prompt-ref-token')) {
                    targetToken = prev;
                    textNodeToClean = container;
                } else {
                    let parent = container.parentNode;
                    while (parent && parent !== editor && !parent.previousSibling) {
                        parent = parent.parentNode;
                    }
                    if (parent && parent !== editor && parent.previousSibling) {
                        let prevEl = parent.previousSibling;
                        if (prevEl && prevEl.nodeType === Node.ELEMENT_NODE && prevEl.classList.contains('prompt-ref-token')) {
                            targetToken = prevEl;
                            textNodeToClean = container;
                        }
                    }
                }
            } else if (container.nodeType === Node.ELEMENT_NODE) {
                if (offset > 0) {
                    let child = container.childNodes[offset - 1];
                    while (child && child.nodeType === Node.TEXT_NODE && child.nodeValue.replace(/\u200B/g, '') === '') {
                        child = child.previousSibling;
                    }
                    if (child && child.nodeType === Node.ELEMENT_NODE) {
                        if (child.classList.contains('prompt-ref-token')) {
                            targetToken = child;
                        } else if (child.lastChild && child.lastChild.nodeType === Node.ELEMENT_NODE && child.lastChild.classList.contains('prompt-ref-token')) {
                            targetToken = child.lastChild;
                        }
                    }
                }
            }

            if (targetToken && editor.contains(targetToken)) {
                event.preventDefault();
                const prevSibling = targetToken.previousSibling;
                const nextSibling = targetToken.nextSibling;
                const parent = targetToken.parentNode;

                targetToken.remove();

                if (textNodeToClean) {
                    textNodeToClean.nodeValue = textNodeToClean.nodeValue.replace(/^\u200B+/, '');
                }
                if (nextSibling && nextSibling.nodeType === Node.TEXT_NODE && nextSibling.nodeValue.startsWith('\u200B')) {
                    nextSibling.nodeValue = nextSibling.nodeValue.replace(/^\u200B+/, '');
                }

                const newRange = document.createRange();
                if (prevSibling && prevSibling.nodeType === Node.TEXT_NODE) {
                    newRange.setStart(prevSibling, prevSibling.nodeValue.length);
                } else if (nextSibling && nextSibling.nodeType === Node.TEXT_NODE) {
                    newRange.setStart(nextSibling, 0);
                } else if (parent && editor.contains(parent)) {
                    newRange.selectNodeContents(parent);
                    newRange.collapse(false);
                } else {
                    newRange.selectNodeContents(editor);
                    newRange.collapse(false);
                }
                newRange.collapse(true);

                sel.removeAllRanges();
                sel.addRange(newRange);
                savePromptSelection(editor);
                cleanEditorEmptyArtifacts(editor);
                editor.dispatchEvent(new Event('input', { bubbles: true }));
                return true;
            }

            return false;
        }

        function handleRichEditorDelete(event, editor) {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return false;
            const range = sel.getRangeAt(0);
            if (!editor.contains(range.commonAncestorContainer)) return false;

            if (!range.collapsed) {
                const hasToken = editor.querySelector('.prompt-ref-token') && (
                    range.cloneContents().querySelector('.prompt-ref-token') ||
                    (range.startContainer.nodeType === Node.ELEMENT_NODE && range.startContainer.classList?.contains('prompt-ref-token')) ||
                    (range.endContainer.nodeType === Node.ELEMENT_NODE && range.endContainer.classList?.contains('prompt-ref-token'))
                );
                if (hasToken) {
                    event.preventDefault();
                    range.deleteContents();
                    cleanEditorEmptyArtifacts(editor);
                    savePromptSelection(editor);
                    editor.dispatchEvent(new Event('input', { bubbles: true }));
                    return true;
                }
                return false;
            }

            let container = range.startContainer;
            let offset = range.startOffset;
            let targetToken = null;

            if (container.nodeType === Node.TEXT_NODE) {
                const textAfter = container.nodeValue.slice(offset);
                if (textAfter.replace(/\u200B/g, '').length > 0) {
                    return false;
                }
                let next = container.nextSibling;
                while (next && next.nodeType === Node.TEXT_NODE && next.nodeValue.replace(/\u200B/g, '') === '') {
                    next = next.nextSibling;
                }
                if (next && next.nodeType === Node.ELEMENT_NODE && next.classList.contains('prompt-ref-token')) {
                    targetToken = next;
                }
            } else if (container.nodeType === Node.ELEMENT_NODE) {
                if (offset < container.childNodes.length) {
                    let child = container.childNodes[offset];
                    while (child && child.nodeType === Node.TEXT_NODE && child.nodeValue.replace(/\u200B/g, '') === '') {
                        child = child.nextSibling;
                    }
                    if (child && child.nodeType === Node.ELEMENT_NODE && child.classList.contains('prompt-ref-token')) {
                        targetToken = child;
                    }
                }
            }

            if (targetToken && editor.contains(targetToken)) {
                event.preventDefault();
                const prevSibling = targetToken.previousSibling;
                const nextSibling = targetToken.nextSibling;
                const parent = targetToken.parentNode;

                targetToken.remove();

                if (nextSibling && nextSibling.nodeType === Node.TEXT_NODE && nextSibling.nodeValue.startsWith('\u200B')) {
                    nextSibling.nodeValue = nextSibling.nodeValue.replace(/^\u200B+/, '');
                }

                const newRange = document.createRange();
                if (nextSibling && nextSibling.nodeType === Node.TEXT_NODE) {
                    newRange.setStart(nextSibling, 0);
                } else if (prevSibling && prevSibling.nodeType === Node.TEXT_NODE) {
                    newRange.setStart(prevSibling, prevSibling.nodeValue.length);
                } else if (parent && editor.contains(parent)) {
                    newRange.selectNodeContents(parent);
                    newRange.collapse(false);
                } else {
                    newRange.selectNodeContents(editor);
                    newRange.collapse(false);
                }
                newRange.collapse(true);

                sel.removeAllRanges();
                sel.addRange(newRange);
                savePromptSelection(editor);
                cleanEditorEmptyArtifacts(editor);
                editor.dispatchEvent(new Event('input', { bubbles: true }));
                return true;
            }

            return false;
        }

        function handleRichEditorCopy(event, editor) {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
            const range = sel.getRangeAt(0);
            if (!editor.contains(range.commonAncestorContainer)) return;

            const cloned = range.cloneContents();
            const serialized = serializePromptRichText(cloned);
            const displayText = getPromptDisplayText(serialized);
            if (event.clipboardData) {
                event.clipboardData.clearData();
                event.clipboardData.setData('text/plain', displayText);
                event.preventDefault();
            }
        }

        function commitRichEditorInput(editor, record = true) {
            const owner = CanvasDocument.active;
            editor.dispatchEvent(new Event('input', { bubbles: true }));
            if (record) commitCanvasEdit({}, { owner, nodes: false });
        }

        function handleRichEditorCut(event, editor) {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
            const range = sel.getRangeAt(0);
            if (!editor.contains(range.commonAncestorContainer)) return;

            handleRichEditorCopy(event, editor);
            range.deleteContents();
            cleanEditorEmptyArtifacts(editor);
            savePromptSelection(editor);
            commitRichEditorInput(editor);
        }

        function checkTextHasPromptRefTokens(text, refImages = []) {
            if (!text) return false;
            if (/\[\[REF:\d+\]\]/.test(text)) return true;
            if (/@([1-9])/.test(text)) return true;
            if (refImages && refImages.length > 0 && /图([1-9])/.test(text)) {
                const match = text.match(/图([1-9])/);
                if (match) {
                    const idx = parseInt(match[1], 10) - 1;
                    if (idx < refImages.length) return true;
                }
            }
            return false;
        }

        function insertPlainTextIntoRichEditor(editor, textToInsert) {
            if (!editor || !textToInsert) return;
            hideRichEditorEnterHint(editor);

            const nodeEl = editor.closest('.node') || editor.closest('.node-type-ai') || editor.closest('.canvas-node');
            const nodeId = nodeEl ? nodeEl.id : null;
            const node = nodeId ? state.nodes.find(n => n.id === nodeId) : null;
            const refImages = node ? (node.orderedRefImages || []) : [];

            const hasRefTokens = checkTextHasPromptRefTokens(textToInsert, refImages);

            let execCommandSucceeded = false;
            // 对于普通纯文本，优先尝试原生的 execCommand('insertText')，完整保留浏览器原生撤销堆栈与换行滚动定位
            if (!hasRefTokens) {
                try {
                    const targetRange = resolvePromptTargetRange(editor);
                    focusAndApplyPromptRange(editor, targetRange);
                    execCommandSucceeded = document.execCommand('insertText', false, textToInsert);
                    if (execCommandSucceeded) {
                        savePromptSelection(editor);
                    }
                } catch (e) {
                    execCommandSucceeded = false;
                }
            }

            if (!execCommandSucceeded) {
                const nodes = parsePasteTextToNodes(textToInsert, refImages);
                insertNodesAtPromptCursor(editor, nodes);
            }

            commitRichEditorInput(editor);
        }

        function insertPromptRefAtCursor(nodeId, refIndex, options = {}) {
            const node = state.nodes.find(n => n.id === nodeId);
            if (!node) return;
            const editor = getRichRefEditor(nodeId);
            if (!editor) return;

            const tokenEl = createPromptRefTokenElement(refIndex);
            hideRichEditorEnterHint(editor);
            insertNodesAtPromptCursor(editor, [tokenEl, document.createTextNode('\u200B')]);
            commitRichEditorInput(editor, options.recordHistory !== false);
        }

        function makeStableFavoriteId(prefix, value) {
            const text = String(value || '');
            let hash = 0;
            for (let i = 0; i < text.length; i++) {
                hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
            }
            return `${prefix}_${Math.abs(hash).toString(36)}`;
        }

        function normalizeFavoritePromptItem(item) {
            if (!item) return null;
            if (typeof item === 'string') {
                const text = item.trim();
                return text ? { id: makeStableFavoriteId('prompt', text), text, createdAt: Date.now() } : null;
            }
            const text = String(item.text || item.prompt || '').trim();
            if (!text) return null;
            return {
                id: item.id || makeStableFavoriteId('prompt', text),
                text,
                createdAt: item.createdAt || Date.now()
            };
        }

        function getNormalizedFavoritePrompts() {
            const seen = new Set();
            return getFavoritePrompts().map(normalizeFavoritePromptItem).filter(item => {
                if (!item || seen.has(item.text)) return false;
                seen.add(item.text);
                return true;
            });
        }

        function saveNormalizedFavoritePrompts(prompts) {
            return saveFavoritePrompts((prompts || []).map(normalizeFavoritePromptItem).filter(Boolean).slice(0, 80));
        }

        function getPromptFavoriteId(promptText) {
            const text = String(promptText || '').trim();
            if (!text) return '';
            const found = getNormalizedFavoritePrompts().find(item => item.text === text);
            return found ? found.id : '';
        }

        function isPromptFavorite(promptText) {
            return !!getPromptFavoriteId(promptText);
        }

        function toggleFavoritePrompt(promptText) {
            const text = String(promptText || '').trim();
            if (!text) {
                showToast('请先输入提示词');
                return false;
            }
            let prompts = getNormalizedFavoritePrompts();
            const exists = prompts.some(item => item.text === text);
            if (exists) {
                prompts = prompts.filter(item => item.text !== text);
            } else {
                prompts.unshift({ id: `prompt_${Date.now().toString(36)}`, text, createdAt: Date.now() });
            }
            if (!saveNormalizedFavoritePrompts(prompts)) return false;
            showToast(exists ? '已取消收藏提示词' : '已收藏提示词');
            return true;
        }

        function formatPromptFavoriteLabel(promptText) {
            const singleLine = getPromptDisplayText(normalizeLegacyPromptRefs(promptText || '')).replace(/\s+/g, ' ').trim();
            if (!singleLine) return '空提示词';
            return singleLine.length > 28 ? `${singleLine.slice(0, 28)}...` : singleLine;
        }

        const DEFAULT_REVERSE_REF_PROMPT = [
            '请根据参考图反推出一段适合直接用于文生图的中文提示词。',
            '重点描述主体、构图、镜头、光线、材质、色彩、风格、背景和细节，不要评价图片，不要提到“参考图”。',
            '只输出最终提示词，不要编号、解释或 Markdown。'
        ].join('\n');

        function normalizeReversePromptItem(item) {
            if (!item) return null;
            if (typeof item === 'string') {
                const text = item.trim();
                return text ? { id: makeStableFavoriteId('reverse', text), text, createdAt: Date.now() } : null;
            }
            const text = String(item.text || item.prompt || '').trim();
            if (!text) return null;
            return {
                id: item.id || makeStableFavoriteId('reverse', text),
                text,
                createdAt: item.createdAt || Date.now()
            };
        }

        function getNormalizedFavoriteReversePrompts() {
            const seen = new Set();
            return getFavoriteReversePrompts().map(normalizeReversePromptItem).filter(item => {
                if (!item || seen.has(item.text)) return false;
                seen.add(item.text);
                return true;
            });
        }

        function saveNormalizedFavoriteReversePrompts(prompts) {
            return saveFavoriteReversePrompts((prompts || []).map(normalizeReversePromptItem).filter(Boolean).slice(0, 40));
        }

        function getReversePromptFavoriteId(promptText) {
            const text = String(promptText || '').trim();
            if (!text) return '';
            const found = getNormalizedFavoriteReversePrompts().find(item => item.text === text);
            return found ? found.id : '';
        }

        function isReversePromptFavorite(promptText) {
            return !!getReversePromptFavoriteId(promptText);
        }

        function toggleFavoriteReversePrompt(promptText) {
            const text = String(promptText || '').trim();
            if (!text) {
                showToast('请先输入反推提示词');
                return false;
            }
            let prompts = getNormalizedFavoriteReversePrompts();
            const exists = prompts.some(item => item.text === text);
            if (exists) {
                prompts = prompts.filter(item => item.text !== text);
            } else {
                prompts.unshift({ id: `reverse_${Date.now().toString(36)}`, text, createdAt: Date.now() });
            }
            if (!saveNormalizedFavoriteReversePrompts(prompts)) return false;
            showToast(exists ? '已取消收藏反推提示词' : '已收藏反推提示词');
            return true;
        }

        function formatReversePromptFavoriteLabel(promptText) {
            const singleLine = String(promptText || '').replace(/\s+/g, ' ').trim();
            if (!singleLine) return '空反推提示词';
            return singleLine.length > 28 ? `${singleLine.slice(0, 28)}...` : singleLine;
        }

        // ==========================================
        // AI 节点绘图参数统一 Schema 驱动架构
        // 集中定义所有持久化与收藏参数，根除散弹式维护与漏参隐患
        // ==========================================
        const AI_PARAM_SCHEMA = [
            {
                key: 'model',
                default: () => window.aiConfig?.defaultModel || '',
                normalize: (val) => String(val || window.aiConfig?.defaultModel || '').trim(),
                inKey: true,
                apply: (node, val) => {
                    node.model = val || window.aiConfig?.defaultModel || '';
                    if (node.model) {
                        const prevAiModel = localStorage.getItem('ai_model');
                        localStorage.setItem('ai_model', node.model);
                        if (prevAiModel !== node.model) window.scheduleGDriveAutoBackup?.();
                    }
                }
            },
            {
                key: 'aspectRatio',
                default: 'Auto',
                normalize: (val) => String(val || 'Auto').trim(),
                inKey: true,
                apply: (node, val) => { node.aspectRatio = val || 'Auto'; }
            },
            {
                key: 'imageSize',
                default: 'Auto',
                normalize: (val) => String(val || 'Auto').trim(),
                inKey: true,
                apply: (node, val) => { node.imageSize = val || 'Auto'; }
            },
            {
                key: 'imageCount',
                default: '1',
                normalize: (val) => String(val || '1').trim(),
                inKey: true,
                apply: (node, val) => { node.imageCount = String(val || '1'); }
            },
            {
                key: 'generationMode',
                default: 'async',
                normalize: (val) => String(val || 'async').toLowerCase() === 'sync' ? 'sync' : 'async',
                inKey: true,
                apply: (node, val) => { node.generationMode = val || 'async'; }
            },
            {
                key: 'imageQuality',
                default: 'auto',
                normalize: (val) => String(val || 'auto').trim(),
                inKey: true,
                apply: (node, val) => { node.imageQuality = val || 'auto'; }
            },
            {
                key: 'imageFormat',
                default: 'png',
                normalize: (val) => String(val || 'png').trim().toLowerCase(),
                inKey: true,
                apply: (node, val) => { node.imageFormat = val || 'png'; }
            },
            {
                key: 'imageBackground',
                default: 'auto',
                normalize: (val, item) => {
                    if (val) return String(val).trim().toLowerCase();
                    if (item && item.transparentBg) return 'transparent';
                    return 'auto';
                },
                inKey: true,
                apply: (node, val) => { node.imageBackground = val || 'auto'; }
            },
            {
                key: 'thinking',
                default: 'medium',
                normalize: (val) => {
                    const valid = ['off', 'minimal', 'medium', 'high'];
                    const str = String(val || '').trim().toLowerCase();
                    return valid.includes(str) ? str : 'medium';
                },
                inKey: true,
                apply: (node, val) => { node.thinking = val || 'medium'; }
            },
            {
                key: 'grounding',
                default: 'off',
                normalize: (val) => (val === 'on' || val === true || val === '1') ? 'on' : 'off',
                inKey: true,
                apply: (node, val) => { node.grounding = val === 'on' ? 'on' : 'off'; }
            },
            {
                key: 'compressRefEnabled',
                default: false,
                normalize: (val) => !!val,
                inKey: true,
                apply: (node, val) => { node.compressRefEnabled = !!val; }
            },
            {
                key: 'reverseRefEnabled',
                default: false,
                normalize: (val) => !!val,
                inKey: true,
                apply: (node, val) => { node.reverseRefEnabled = !!val; }
            },
            {
                key: 'reverseModel',
                default: '',
                normalize: (val) => String(val || '').trim(),
                inKey: true,
                apply: (node, val) => { if (val) node.reverseModel = val; }
            }
        ];

        function registerAIParamDefinition(def) {
            if (!def || !def.key) return;
            const existingIdx = AI_PARAM_SCHEMA.findIndex(d => d.key === def.key);
            if (existingIdx !== -1) {
                AI_PARAM_SCHEMA[existingIdx] = { ...AI_PARAM_SCHEMA[existingIdx], ...def };
            } else {
                AI_PARAM_SCHEMA.push(def);
            }
        }

        function normalizeAIParamFavoriteItem(item) {
            if (!item || typeof item !== 'object') return null;
            const res = {};
            // 1. 根据 Schema 规范提取所有已注册参数
            AI_PARAM_SCHEMA.forEach(def => {
                const rawVal = item[def.key];
                const defVal = typeof def.default === 'function' ? def.default() : def.default;
                res[def.key] = def.normalize ? def.normalize(rawVal !== undefined ? rawVal : defVal, item) : (rawVal !== undefined ? rawVal : defVal);
            });
            // 2. 动态保留未在 Schema 中显式定义的其他业务属性，杜绝未来临时扩展参数被硬编码抹除
            Object.keys(item).forEach(k => {
                if (!(k in res) && k !== 'id' && k !== 'name' && k !== 'createdAt') {
                    res[k] = item[k];
                }
            });
            res.name = typeof item.name === 'string' ? item.name.trim() : '';
            res.createdAt = item.createdAt || Date.now();
            const key = getAIParamFavoriteKey(res);
            res.id = item.id || makeStableFavoriteId('params', key);
            return res;
        }

        function getNormalizedFavoriteAIParams() {
            const seen = new Set();
            const original = getFavoriteAIParams();
            const list = original.map(normalizeAIParamFavoriteItem).filter(item => {
                if (!item) return false;
                const key = getAIParamFavoriteKey(item);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
            listDrafts.set(list, listDrafts.get(original));
            return list;
        }

        function saveNormalizedFavoriteAIParams(params) {
            const ordered = (params || []).map(normalizeAIParamFavoriteItem).filter(Boolean).slice(0, 30);
            if (listDrafts.has(params)) listDrafts.set(ordered, listDrafts.get(params));
            if (!saveFavoriteAIParams(ordered)) return false;
            window.refreshAllAINodesParamFavorites?.();
            return true;
        }

        function getNodeAIParamSnapshot(node) {
            if (!node || typeof node !== 'object') return {};
            const snapshot = {};
            if (node.lovartSpec && node.lovartSpec.id === node.model) snapshot.lovartSpec = node.lovartSpec;
            AI_PARAM_SCHEMA.forEach(def => {
                const rawVal = node[def.key];
                const defVal = typeof def.default === 'function' ? def.default() : def.default;
                snapshot[def.key] = def.normalize ? def.normalize(rawVal !== undefined ? rawVal : defVal, node) : (rawVal !== undefined ? rawVal : defVal);
            });
            return snapshot;
        }

        function getAIParamFavoriteKey(params) {
            if (!params || typeof params !== 'object') return '';
            // 无论是来自 node 节点对象还是已存储的 favorite 项，统一由 Schema 提取并按顺序拼装
            const p = (params.id && params.createdAt) ? params : getNodeAIParamSnapshot(params);
            return AI_PARAM_SCHEMA
                .filter(def => def.inKey)
                .map(def => {
                    const rawVal = p[def.key];
                    const defVal = typeof def.default === 'function' ? def.default() : def.default;
                    const val = def.normalize ? def.normalize(rawVal !== undefined ? rawVal : defVal, p) : (rawVal !== undefined ? rawVal : defVal);
                    if (typeof val === 'boolean') return val ? '1' : '0';
                    return String(val ?? '');
                })
                .join('|');
        }

        function getAIParamFavoriteId(params) {
            const key = getAIParamFavoriteKey(params);
            const found = getNormalizedFavoriteAIParams().find(item => getAIParamFavoriteKey(item) === key);
            return found ? found.id : '';
        }

        function isAIParamFavoriteForNode(node) {
            return !!getAIParamFavoriteId(getNodeAIParamSnapshot(node));
        }

        function toggleFavoriteAIParams(node) {
            if (!node) return false;
            const snapshot = getNodeAIParamSnapshot(node);
            const key = getAIParamFavoriteKey(snapshot);
            let params = getNormalizedFavoriteAIParams();
            const exists = params.some(item => getAIParamFavoriteKey(item) === key);
            if (exists) {
                params.splice(params.findIndex(item => getAIParamFavoriteKey(item) === key), 1);
            } else {
                params.unshift({ ...snapshot, id: `params_${Date.now().toString(36)}`, createdAt: Date.now() });
            }
            if (!saveNormalizedFavoriteAIParams(params)) return false;
            showToast(exists ? '已取消收藏参数' : '已收藏参数');
            return true;
        }

        function matchesFavoriteEdit(target, expected) {
            if (target && (!expected || JSON.stringify({ ...target, createdAt: 0 }) === JSON.stringify({ ...expected, createdAt: 0 }))) return true;
            showToast('收藏已在其他窗口变更，请重新打开编辑');
            return false;
        }

        function updateFavoriteAIParam(favoriteId, newAttrs, expected) {
            if (!favoriteId || !newAttrs || typeof newAttrs !== 'object') return false;
            let params = getNormalizedFavoriteAIParams();
            const target = params.find(item => item.id === favoriteId);
            if (!matchesFavoriteEdit(target, expected)) return false;

            const merged = { ...target, ...newAttrs };
            const normalized = normalizeAIParamFavoriteItem(merged);
            if (!normalized) return false;
            // 保持原有的 id 与 createdAt
            normalized.id = target.id;
            normalized.createdAt = target.createdAt;
            if (newAttrs.name !== undefined) {
                normalized.name = typeof newAttrs.name === 'string' ? newAttrs.name.trim() : '';
            }

            const key = getAIParamFavoriteKey(normalized);
            if (params.some(item => item.id !== favoriteId && getAIParamFavoriteKey(item) === key)) {
                showToast('已有相同的收藏参数，原记录已保留');
                return false;
            }
            const targetIdx = params.findIndex(item => item.id === favoriteId);
            if (targetIdx !== -1) {
                params[targetIdx] = normalized;
            }

            return saveNormalizedFavoriteAIParams(params);
        }

        function renameFavoriteAIParam(favoriteId, newName, expected) {
            if (!favoriteId) return false;
            let params = getNormalizedFavoriteAIParams();
            const target = params.find(item => item.id === favoriteId);
            if (!matchesFavoriteEdit(target, expected)) return false;
            const cleanedName = typeof newName === 'string' ? newName.trim() : '';
            target.name = cleanedName;
            return saveNormalizedFavoriteAIParams(params);
        }

        function reorderFavoriteAIParams(fromIndex, toIndex) {
            let params = getNormalizedFavoriteAIParams();
            if (fromIndex < 0 || fromIndex >= params.length || toIndex < 0 || toIndex >= params.length || fromIndex === toIndex) {
                return false;
            }
            const [moved] = params.splice(fromIndex, 1);
            params.splice(toIndex, 0, moved);
            return saveNormalizedFavoriteAIParams(params);
        }

        function moveFavoriteAIParam(favoriteId, direction) {
            const params = getNormalizedFavoriteAIParams();
            const index = params.findIndex(item => item.id === favoriteId);
            if (index === -1) return false;
            let targetIndex = index;
            if (direction === 'up' || direction === 'forward' || direction === 'prev') {
                targetIndex = index - 1;
            } else if (direction === 'down' || direction === 'backward' || direction === 'next') {
                targetIndex = index + 1;
            } else if (direction === 'top' || direction === 'first') {
                targetIndex = 0;
            } else if (direction === 'bottom' || direction === 'last') {
                targetIndex = params.length - 1;
            }
            if (targetIndex < 0 || targetIndex >= params.length || targetIndex === index) return false;
            return reorderFavoriteAIParams(index, targetIndex);
        }

        function deleteFavoriteAIParam(favoriteId) {
            if (!favoriteId) return false;
            const params = getNormalizedFavoriteAIParams();
            const index = params.findIndex(item => item.id === favoriteId);
            if (index < 0) return false;
            params.splice(index, 1);
            return saveNormalizedFavoriteAIParams(params);
        }

        function applyAIParamFavoriteToNode(node, favoriteId) {
            if (!node || !favoriteId) return false;
            const favorite = getNormalizedFavoriteAIParams().find(item => item.id === favoriteId);
            if (!favorite) return false;
            // 1. 由 Schema 遍历套用所有注册字段
            AI_PARAM_SCHEMA.forEach(def => {
                if (favorite[def.key] !== undefined) {
                    if (def.apply) {
                        def.apply(node, favorite[def.key]);
                    } else {
                        node[def.key] = favorite[def.key];
                    }
                }
            });
            // 2. 动态套用未在 Schema 中显式定义的业务扩展属性
            Object.keys(favorite).forEach(k => {
                if (!['id', 'name', 'createdAt'].includes(k) && !AI_PARAM_SCHEMA.some(d => d.key === k)) {
                    node[k] = favorite[k];
                }
            });
            if (node.model) {
                const prevAiModel = localStorage.getItem('ai_model');
                localStorage.setItem('ai_model', node.model);
                if (prevAiModel !== node.model) window.scheduleGDriveAutoBackup?.();
            }
            saveLastAIParams(node);
            return true;
        }

        function getShortModelName(modelId) {
            if (localAgent.isLocal(modelId)) return localAgent.name(modelId);
            if (!modelId) return '';
            const model = typeof getAllModels === 'function' ? getAllModels().find(m => m.id === modelId) : null;
            const name = model && typeof getModelDisplayName === 'function' ? getModelDisplayName(model) : (model?.name || modelId);
            return name.length > 18 ? `${name.slice(0, 18)}...` : name;
        }

        function getAIParamFavoriteDefaultLabel(params) {
            const p = normalizeAIParamFavoriteItem(params) || getNodeAIParamSnapshot(params);
            const isGPT2 = typeof window.isGPTImage2Model === 'function' && window.isGPTImage2Model(p.model);
            const qualityStr = p.imageQuality && p.imageQuality !== 'auto' ? ` · 质量 ${p.imageQuality}` : '';
            const formatStr = !isGPT2 && p.imageFormat && p.imageFormat !== 'png' ? ` · 格式 ${p.imageFormat.toUpperCase()}` : '';
            const bgLabelMap = { opaque: '不透明', transparent: '透明' };
            const bgStr = p.imageBackground && p.imageBackground !== 'auto' ? ` · ${bgLabelMap[p.imageBackground] || p.imageBackground}` : '';
            const thinkingMap = { minimal: '轻度思考', medium: '中度思考', high: '深度思考', off: '无思考' };
            const thinkingStr = p.thinking && p.thinking !== 'medium' && thinkingMap[p.thinking] ? ` · ${thinkingMap[p.thinking]}` : '';
            const groundingStr = (p.grounding === 'on' || p.grounding === true) ? ' · 检索' : '';
            const reverseStr = p.reverseRefEnabled ? ` · 反推` : '';
            if (isGPT2) {
                return `${p.imageSize || 'auto'} · ${p.imageCount || '1'}张${qualityStr}${bgStr}${thinkingStr}${groundingStr}${reverseStr}`;
            }
            return `${p.aspectRatio || 'Auto'} · ${p.imageSize || 'Auto'} · ${p.imageCount || '1'}张${qualityStr}${formatStr}${bgStr}${thinkingStr}${groundingStr}${reverseStr}`;
        }

        function formatAIParamFavoriteLabel(params) {
            const p = normalizeAIParamFavoriteItem(params) || getNodeAIParamSnapshot(params);
            if (p.name && p.name.trim()) {
                return p.name.trim();
            }
            return getAIParamFavoriteDefaultLabel(p);
        }

        function formatAIParamFavoriteTitle(params) {
            const p = normalizeAIParamFavoriteItem(params) || getNodeAIParamSnapshot(params);
            const modelName = getShortModelName(p.model);
            const modeName = p.generationMode === 'sync' ? '同步' : '异步';
            const defaultLabel = getAIParamFavoriteDefaultLabel(p);
            const hasCustomName = !!(p.name && p.name.trim());
            const paramDetail = `${modelName ? `${modelName} · ` : ''}${defaultLabel} · ${modeName}`;
            if (hasCustomName) {
                return `${p.name.trim()} (${paramDetail})\n💡 双击重命名 · 拖拽排序 · 右键更多操作`;
            }
            return `${paramDetail}\n💡 双击重命名 · 拖拽排序 · 右键更多操作`;
        }

window.renderChatMessageContent = renderChatMessageContent;
window.normalizeLegacyPromptRefs = normalizeLegacyPromptRefs;
window.getPromptDisplayText = getPromptDisplayText;
window.createPromptRefTokenElement = createPromptRefTokenElement;
window.renderPromptRichText = renderPromptRichText;
window.serializePromptRichText = serializePromptRichText;
window.syncAIPromptEditorToNode = syncAIPromptEditorToNode;
window.getRichEditorCaretLineText = getRichEditorCaretLineText;
window.isRichEditorCaretOnEmptyLine = isRichEditorCaretOnEmptyLine;
window.hideRichEditorEnterHint = hideRichEditorEnterHint;
window.updateRichEditorEnterHint = updateRichEditorEnterHint;
window.shouldGenerateFromBlankLine = shouldGenerateFromBlankLine;
window.insertNodesAtPromptCursor = insertNodesAtPromptCursor;
window.getClipboardPlainText = getClipboardPlainText;
window.handleRichEditorPaste = handleRichEditorPaste;
window.savePromptSelection = savePromptSelection;
window.placeEditorCaretAtEnd = placeEditorCaretAtEnd;
window.getRichRefEditor = getRichRefEditor;
window.setRichEditorContent = setRichEditorContent;
window.captureChatDraft = captureChatDraft;
window.setChatDraft = setChatDraft;
window.insertTextAtCursor = insertTextAtCursor;
window.insertPlainTextIntoRichEditor = insertPlainTextIntoRichEditor;
window.insertPromptRefAtCursor = insertPromptRefAtCursor;
window.getNormalizedFavoritePrompts = getNormalizedFavoritePrompts;
window.getPromptFavoriteId = getPromptFavoriteId;
window.isPromptFavorite = isPromptFavorite;
window.toggleFavoritePrompt = toggleFavoritePrompt;
window.formatPromptFavoriteLabel = formatPromptFavoriteLabel;
window.AI_PARAM_SCHEMA = AI_PARAM_SCHEMA;
window.registerAIParamDefinition = registerAIParamDefinition;
window.normalizeAIParamFavoriteItem = normalizeAIParamFavoriteItem;
window.getNormalizedFavoriteAIParams = getNormalizedFavoriteAIParams;
window.getNodeAIParamSnapshot = getNodeAIParamSnapshot;
window.getAIParamFavoriteId = getAIParamFavoriteId;
window.isAIParamFavoriteForNode = isAIParamFavoriteForNode;
window.toggleFavoriteAIParams = toggleFavoriteAIParams;
window.applyAIParamFavoriteToNode = applyAIParamFavoriteToNode;
window.formatAIParamFavoriteLabel = formatAIParamFavoriteLabel;
window.formatAIParamFavoriteTitle = formatAIParamFavoriteTitle;
window.getAIParamFavoriteDefaultLabel = getAIParamFavoriteDefaultLabel;
window.updateFavoriteAIParam = updateFavoriteAIParam;
window.renameFavoriteAIParam = renameFavoriteAIParam;
window.reorderFavoriteAIParams = reorderFavoriteAIParams;
window.moveFavoriteAIParam = moveFavoriteAIParam;
window.deleteFavoriteAIParam = deleteFavoriteAIParam;
window.DEFAULT_REVERSE_REF_PROMPT = DEFAULT_REVERSE_REF_PROMPT;
window.getNormalizedFavoriteReversePrompts = getNormalizedFavoriteReversePrompts;
window.getReversePromptFavoriteId = getReversePromptFavoriteId;
window.isReversePromptFavorite = isReversePromptFavorite;
window.toggleFavoriteReversePrompt = toggleFavoriteReversePrompt;
window.cleanEditorEmptyArtifacts = cleanEditorEmptyArtifacts;
window.handleRichEditorBackspace = handleRichEditorBackspace;
window.handleRichEditorDelete = handleRichEditorDelete;
window.handleRichEditorCopy = handleRichEditorCopy;
window.handleRichEditorCut = handleRichEditorCut;
window.formatReversePromptFavoriteLabel = formatReversePromptFavoriteLabel;
window.ensureEditorCaretValid = ensureEditorCaretValid;

