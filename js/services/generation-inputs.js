// 只按发起文档的节点、连线和分组规划输入。重试和首次生成共用组合次序。
const generationInputs = (() => {
    async function refreshInputFolders(folders) {
        const results = await Promise.all(folders.map(folder => refreshFolderNodeImages(folder, { silent: true })));
        return folders.find((folder, i) => !Array.isArray(results[i]) || folder.folderError);
    }

    // 文件夹枚举和反推可能晚于断线、换目录或撤销。按对象和输入关系核对，其他节点的编辑不影响本次请求。
    function captureGenerationInputs(node, owner = CanvasDocument.active) {
        const inputs = indexCanvasInputs(undefined, owner);
        const directSources = inputs.sources(node.id);
        const folders = [];
        const bindings = [];
        const pending = new Set(directSources);
        for (const source of pending) {
            if (source.type === 'folder') {
                folders.push(source);
                bindings.push([source, source.folderPath, folderAccess(source)?.handle, !!source.includeSubfolders]);
            }
            if (source.type === 'group' || (source.type === 'parallel' && node.type !== 'chat')) {
                const list = source.type === 'group' ? inputs.children(source.id) : inputs.sources(source.id);
                for (const child of list) pending.add(child);
            }
        }
        // 等待目录枚举时可能切页。机位和工程图的解析依赖当前文档，提前绑定非目录输入。
        if (folders.length) {
            const refs = new Map();
            for (const source of pending) {
                if (source.type !== 'folder') refs.set(source, getNodeOutputImageReference(source));
            }
            inputs.reference = source => refs.get(source);
        }
        function stillLinked() {
            if (!owner.owns(node) || !canvasTabs.isOpen(owner)) return false;
            const now = indexCanvasInputs(undefined, owner);
            const same = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);
            if (!same(directSources, now.sources(node.id))) return false;
            for (const source of pending) {
                if (source.type === 'group' && !same(inputs.children(source.id), now.children(source.id))) return false;
                if (source.type === 'parallel' && !same(inputs.sources(source.id), now.sources(source.id))) return false;
            }
            return bindings.every(([folder, path, handle, recursive]) => folder.folderPath === path &&
                folderAccess(folder)?.handle === handle && !!folder.includeSubfolders === recursive);
        }
        return { inputs, directSources, folders, stillLinked };
    }

    // 文件夹刷新和任务组装共用相同的维度顺序，避免重试前误读其他分支。
    function generationInputLayout(directSources, inputs) {
        // 几何空间位置排序器：优先自上而下 (Y坐标，容差5px)，其次自左而右 (X坐标)
        const sortNodesBySpatialPosition = (nodes) => {
            if (!Array.isArray(nodes) || nodes.length <= 1) return nodes ? [...nodes] : [];
            return [...nodes].sort((a, b) => {
                const ay = Number(a?.y) || 0;
                const by = Number(b?.y) || 0;
                const diffY = ay - by;
                if (Math.abs(diffY) > 5) return diffY;
                const ax = Number(a?.x) || 0;
                const bx = Number(b?.x) || 0;
                return ax - bx;
            });
        };

        const parallelSources = sortNodesBySpatialPosition(directSources.filter(n => n.type === 'parallel'));
        const groupSources = sortNodesBySpatialPosition(directSources.filter(n => n.type === 'group'));
        const staticSources = directSources.filter(n => n.type !== 'parallel' && n.type !== 'group');
        const groups = parallelSources.map(pn => sortNodesBySpatialPosition(inputs.sources(pn.id))).filter(group => group.length);
        if (groupSources.length) groups.push(groupSources);
        return { groups, staticSources };
    }

    function retryInputScope(layout, inputs, ids) {
        if (!ids?.length) return null;
        if (layout.groups.length !== ids.length) return null;
        let chosen = layout.groups.map((group, i) => group.find(source => source.id === ids[i]));
        if (chosen.some(source => !source)) {
            // 仅移动并行节点时仍按原顺序组合。来源跨组重叠或已移除时不猜位置。
            const groups = ids.map(id => layout.groups.filter(group => group.some(source => source.id === id)));
            if (groups.some(matches => matches.length !== 1)) return null;
            const ordered = groups.map(([group]) => group);
            if (new Set(ordered).size !== ids.length) return null;
            chosen = ordered.map((group, i) => group.find(source => source.id === ids[i]));
        }
        const required = new Set([...layout.staticSources, ...chosen]);
        for (const source of chosen) {
            if (source.type === 'group') for (const child of inputs.children(source.id)) required.add(child);
        }
        return { chosen, required };
    }

    // 只用于找回同一份输入，不存路径，不读取文件内容。相同位置和大小的替换仍视作该文件。
    function folderSelectionKey(folder, ref) {
        const location = ref.path || ((folder.folderPath || '') + '/' + (ref.relativePath || ref.name));
        const value = location.replaceAll('\\', '/') + '|' + ref.size;
        let a = 2166136261, b = 5381;
        for (let i = 0; i < value.length; i++) {
            const c = value.charCodeAt(i);
            a = Math.imul(a ^ c, 16777619);
            b = Math.imul(b, 33) ^ c;
        }
        return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
    }

    // 有来源的预览按原分支重试。旧工程单一文件夹可用首张参考图名，不能确定时不猜图号。
    function selectRetryCombination(dimensions, retry) {
        const { preview, index, resultIndex } = retry;
        const sources = preview.sourceNodeIds;
        const filename = preview.results?.[resultIndex]?.referenceFilename;
        let position = Number.isSafeInteger(index) && index >= 0 ? index : 0;
        const selection = new Array(dimensions.length);
        for (let i = dimensions.length - 1; i >= 0; i--) {
            const choices = dimensions[i];
            const byIndex = choices[position % choices.length];
            position = Math.floor(position / choices.length);
            const key = preview.sourceFolderKeys?.[i];
            let matches = sources?.length ? choices.filter(c => c.sourceNodeId === sources[i]) : choices;
            if (key) {
                matches = matches.filter(c => c.folderKey === key);
            } else if (matches.some(c => c.folderKey)) {
                if (dimensions.length === 1 && filename) {
                    matches = matches.filter(c => c.folderKey && getReferenceImageFilename(c.refs[0]) === filename);
                }
            } else if (!sources?.length) {
                matches = [byIndex];
            }
            if (matches.length !== 1) return null;
            selection[i] = matches[0];
        }
        return selection;
    }

    function planGenerationInputs(node, directSources, baseNodePrompt, inputs, retry = null, layout = generationInputLayout(directSources, inputs)) {
        const reference = inputs.reference || getNodeOutputImageReference;
        // 提取单个上游节点作为分支项时的图文内容集合
        const extractBranchesFromSource = (srcNode) => {
            if (!srcNode) return [];
            if (srcNode.type === 'folder') {
                const folderRefs = typeof getFolderNodeImageRefs === 'function' ? getFolderNodeImageRefs(srcNode) : [];
                return folderRefs.map(ref => ({
                    text: '',
                    refs: [ref],
                    folderKey: folderSelectionKey(srcNode, ref),
                    sourceNodeId: srcNode.id
                }));
            }
            if (srcNode.type === 'group') {
                const groupChildren = inputs.children(srcNode.id);
                const groupTexts = groupChildren.map(getNodeOutputText).filter(Boolean);
                const groupRefs = [];
                groupChildren.forEach(child => {
                    if (child.type === 'folder') {
                        groupRefs.push(...getFolderNodeImageRefs(child));
                    } else {
                        const ref = reference(child);
                        if (ref) groupRefs.push(ref);
                    }
                });
                return [{
                    text: groupTexts.join('\n'),
                    refs: groupRefs,
                    sourceNodeId: srcNode.id
                }];
            }
            const text = getNodeOutputText(srcNode) || '';
            const imgRef = reference(srcNode);
            return [{
                text: text,
                refs: imgRef ? [imgRef] : [],
                sourceNodeId: srcNode.id
            }];
        };

        const { staticSources, groups } = layout;
        const dimensions = groups.map(group => group.flatMap(extractBranchesFromSource)).filter(branches => branches.length);

        // 3. 直连的静态共享输入（静态文本与静态参考图）
        const staticTexts = staticSources.map(getNodeOutputText).filter(Boolean);
        const staticPrompt = [staticTexts.join('\n'), baseNodePrompt].filter(Boolean).join('\n');

        // 确保同步节点最新的有序参考图，保留用户拖动调整后的准确排序
        const currentOrderedRefs = typeof syncNodeOrderedReferenceImages === 'function'
            ? syncNodeOrderedReferenceImages(node, { inputs, includeParallelInputs: true })
            : (node.orderedRefImages || []);

        const rawStaticRefs = [];
        staticSources.forEach(src => {
            if (src.type === 'folder') {
                rawStaticRefs.push(...getFolderNodeImageRefs(src));
            } else {
                const ref = reference(src);
                if (ref) rawStaticRefs.push(ref);
            }
        });

        // 按照 node.orderedRefImages 中的用户拖动排序来组织静态参考图
        const staticRefs = [];
        if (Array.isArray(currentOrderedRefs) && currentOrderedRefs.length > 0) {
            const staticKeyMap = new Map();
            rawStaticRefs.forEach(ref => {
                const key = typeof getReferenceImageSourceKey === 'function' ? getReferenceImageSourceKey(ref) : JSON.stringify(ref);
                if (!staticKeyMap.has(key)) staticKeyMap.set(key, []);
                staticKeyMap.get(key).push(ref);
            });

            currentOrderedRefs.forEach(orderedRef => {
                if (orderedRef && orderedRef.type === 'parallel-ref') return;
                const key = typeof getReferenceImageSourceKey === 'function' ? getReferenceImageSourceKey(orderedRef) : JSON.stringify(orderedRef);
                const bucket = staticKeyMap.get(key);
                if (bucket && bucket.length > 0) {
                    staticRefs.push(bucket.shift());
                } else if (rawStaticRefs.some(r => (r.url && r.url === orderedRef.url) || (r.nodeId && r.nodeId === orderedRef.nodeId))) {
                    staticRefs.push(orderedRef);
                }
            });

            // 若有遗漏（未在 orderedRefImages 中列出），按原样补全
            rawStaticRefs.forEach(ref => {
                if (!staticRefs.includes(ref)) {
                    staticRefs.push(ref);
                }
            });
        } else {
            staticRefs.push(...rawStaticRefs);
        }

        // 4. 计算多维笛卡尔积组合，生成并发任务列表
        let tasks = [];
        if (dimensions.length === 0) {
            tasks = [{ prompt: staticPrompt, refs: staticRefs, sourceNodeIds: [] }];
        } else {
            if (retry) {
                const selected = selectRetryCombination(dimensions, retry);
                if (!selected) {
                    CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, '无法确定原来的参考图，请检查文件夹或重新生成');
                    return;
                }
                selected.forEach((branch, i) => { dimensions[i] = [branch]; });
            }
            const MAX_CARTESIAN_TASKS = 60;
            let combinationsCount = 1;
            for (const branches of dimensions) {
                combinationsCount *= branches.length;
                if (combinationsCount > MAX_CARTESIAN_TASKS) {
                    CanvasBus.emit(CanvasEvents.GENERATION_NOTICE, `并行组合数 ${combinationsCount} 超过上限 ${MAX_CARTESIAN_TASKS}，请减少并行输入或图片数量`);
                    return;
                }
            }
            const cartesian = (arrs) => arrs.reduce((acc, curr) => {
                const res = [];
                acc.forEach(a => {
                    curr.forEach(b => {
                        res.push([...a, b]);
                    });
                });
                return res;
            }, [[]]);

            const combinations = cartesian(dimensions);
            tasks = combinations.map(combination => {
                const branchTexts = combination.map(b => b.text).filter(Boolean);
                const promptParts = [...branchTexts];
                if (staticPrompt) promptParts.push(staticPrompt);
                const fullPrompt = promptParts.filter(Boolean).join('\n');

                const branchRefs = combination.flatMap(b => b.refs || []).filter(Boolean);
                const fullRefs = [...branchRefs, ...staticRefs];
                const branchSourceIds = combination.map(b => b.sourceNodeId).filter(Boolean);

                return {
                    prompt: fullPrompt,
                    refs: fullRefs,
                    sourceNodeIds: branchSourceIds,
                    sourceFolderKeys: combination.some(b => b.folderKey) ? combination.map(b => b.folderKey || '') : undefined
                };
            });
        }
        return { tasks, basePrompt: staticPrompt, baseRefImages: currentOrderedRefs };
    }

    return { capture: captureGenerationInputs, refreshFolders: refreshInputFolders, layout: generationInputLayout, retryScope: retryInputScope, plan: planGenerationInputs };
})();
