const inlineDownloadProgressState = new Map();

function getInlineDownloadButtons(button, operationKey) {
    const buttons = button ? [button] : [];
    if (!operationKey) return buttons;

    for (const candidate of document.querySelectorAll('[data-download-operation-key]')) {
        if (candidate.dataset.downloadOperationKey === operationKey && !buttons.includes(candidate)) {
            buttons.push(candidate);
        }
    }
    return buttons;
}

function applyInlineDownloadProgress(button, percent) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    button.classList.add('igd-inline-downloading');
    button.disabled = true;
    button.style.setProperty('--inline-download-progress', `${value}%`);
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-valuenow', Math.round(value));
}

function clearInlineDownloadProgress(button) {
    button.classList.remove('igd-inline-downloading');
    button.disabled = false;
    button.style.removeProperty('--inline-download-progress');
    button.removeAttribute('aria-busy');
    button.removeAttribute('aria-valuenow');
}

function setInlineDownloadProgress(button, percent, operationKey = button?.dataset.downloadOperationKey || '') {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    if (operationKey) inlineDownloadProgressState.set(operationKey, value);
    for (const candidate of getInlineDownloadButtons(button, operationKey)) {
        applyInlineDownloadProgress(candidate, value);
    }
}

function restoreInlineDownloadProgress(button) {
    const operationKey = button?.dataset.downloadOperationKey || '';
    if (!operationKey || !inlineDownloadProgressState.has(operationKey)) return;
    applyInlineDownloadProgress(button, inlineDownloadProgressState.get(operationKey));
}

function resetInlineDownloadProgress(button, operationKey = button?.dataset.downloadOperationKey || '') {
    const buttons = getInlineDownloadButtons(button, operationKey);
    if (operationKey) inlineDownloadProgressState.delete(operationKey);
    for (const candidate of buttons) clearInlineDownloadProgress(candidate);
}

async function getInlineDownloadData(type, shortcode) {
    if (type === 'post') {
        if (shortcode) return downloadPostPhotos(shortcode);
        appState.setCurrentShortcode();
        return downloadPostPhotos();
    }
    if (type === 'highlights') {
        appState.setCurrentHightlightsId();
        return downloadStoryPhotos('highlights');
    }
    appState.setCurrentUsername();
    return downloadStoryPhotos('stories');
}

function getMediaId(value) {
    return String(value ?? '').match(/^\d+/)?.[0] ?? '';
}

function getMediaCacheId(mediaUrl) {
    if (!mediaUrl || mediaUrl.startsWith('blob:')) return '';
    try {
        let cacheKey = new URL(mediaUrl).searchParams.get('ig_cache_key') || '';
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                cacheKey = decodeURIComponent(cacheKey);
            } catch {
                break;
            }
        }
        return atob(cacheKey).match(/\d{10,}/)?.[0] ?? '';
    } catch {
        return '';
    }
}

function getMediaUrlPath(mediaUrl) {
    if (!mediaUrl || mediaUrl.startsWith('blob:')) return '';
    try {
        return new URL(mediaUrl).pathname;
    } catch {
        return '';
    }
}

function findMediaByRenderedUrl(data, mediaUrl) {
    const selectedCacheId = getMediaCacheId(mediaUrl);
    if (selectedCacheId) {
        const mediaByCacheId = data.media.find((item) =>
            [item.url, item.previewUrl].some(
                (candidateUrl) =>
                    getMediaId(item.id) === selectedCacheId || getMediaCacheId(candidateUrl) === selectedCacheId,
            ),
        );
        if (mediaByCacheId) return mediaByCacheId;
    }

    const selectedPath = getMediaUrlPath(mediaUrl);
    if (!selectedPath) return null;
    return (
        data.media.find((item) =>
            [item.url, item.previewUrl].some((candidateUrl) => getMediaUrlPath(candidateUrl) === selectedPath),
        ) ?? null
    );
}

function resolveSelectedStoryMedia(data, selection) {
    if (!selection) return null;

    const selectedMediaId = getMediaId(selection.mediaId);
    if (selectedMediaId) {
        const mediaById = data.media.find((item) => getMediaId(item.id) === selectedMediaId);
        if (mediaById) return mediaById;
    }

    const mediaBySource = findMediaByRenderedUrl(data, selection.sourceUrl);
    if (mediaBySource) return mediaBySource;

    const mediaByPoster = findMediaByRenderedUrl(data, selection.posterUrl);
    if (mediaByPoster) return mediaByPoster;

    if (!selection.stable) return null;

    const index = Number(selection.index);
    const itemCount = Number(selection.itemCount);
    if (
        selection.indexConfident &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < data.media.length &&
        itemCount === data.media.length
    ) {
        return data.media[index];
    }

    return null;
}

function resolveSelectedPostMedia(data, selection, shortcode) {
    if (!selection || selection.shortcode !== shortcode) return null;

    const mediaBySource =
        findMediaByRenderedUrl(data, selection.sourceUrl) ?? findMediaByRenderedUrl(data, selection.posterUrl);
    if (mediaBySource) return mediaBySource;

    if (!selection.stable) return null;

    const index = Number(selection.index);
    const itemCount = Number(selection.itemCount);
    const indexMatchesMedia = selection.indexSource === 'track' || itemCount === data.media.length;
    const mediaByIndex =
        selection.indexConfident &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < data.media.length &&
        indexMatchesMedia
            ? data.media[index]
            : null;

    return mediaByIndex;
}

async function downloadInlineMedia({
    button,
    type,
    downloadAll = false,
    index = 0,
    selection = null,
    shortcode,
    operationKey = '',
}) {
    if (button.disabled) return;
    setInlineDownloadProgress(button, 0, operationKey);
    try {
        const data = await getInlineDownloadData(type, shortcode);
        if (!data?.media?.length) throw new Error('No downloadable media found');

        if (!downloadAll) {
            let item = null;
            if (type === 'stories' || type === 'highlights') item = resolveSelectedStoryMedia(data, selection);
            else if (type === 'post') item = resolveSelectedPostMedia(data, selection, shortcode);
            else item = data.media[Math.min(Math.max(index, 0), data.media.length - 1)];
            if (!item) throw new Error('Unable to identify the currently displayed media safely');
            const blob = await fetchBestMediaBlob(item, ({ percent }) =>
                setInlineDownloadProgress(button, percent, operationKey),
            );
            setInlineDownloadProgress(button, 100, operationKey);
            saveFile(blob, getMediaFileName(data, item, blob));
            return;
        }

        const files = [];
        const usedNames = new Set();
        let processed = 0;
        for (const item of data.media) {
            const blob = await fetchBestMediaBlob(item, ({ percent }) => {
                setInlineDownloadProgress(button, ((processed + percent / 100) / data.media.length) * 95, operationKey);
            });
            files.push({ title: getUniqueArchiveEntryName(getMediaFileName(data, item, blob), usedNames), data: blob });
            processed++;
            if (bulkDownloadPreferences.usesSeparateFiles()) {
                saveFile(blob, getUniqueArchiveEntryName(getMediaFileName(data, item, blob), usedNames));
            }
            setInlineDownloadProgress(button, (processed / data.media.length) * 95, operationKey);
        }

        setInlineDownloadProgress(button, 96, operationKey);
        if (bulkDownloadPreferences.usesZip()) {
            const zip = await createZip(files);
            setInlineDownloadProgress(button, 100, operationKey);
            saveFile(zip, getArchiveFileName(data));
        } else {
            setInlineDownloadProgress(button, 100, operationKey);
        }
    } catch (error) {
        console.log(error);
    } finally {
        setTimeout(() => resetInlineDownloadProgress(button, operationKey), 300);
    }
}
