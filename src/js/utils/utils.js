function saveFile(blob, fileName) {
    const a = document.createElement('a');
    a.download = fileName;
    a.href = URL.createObjectURL(blob);
    a.click();
    URL.revokeObjectURL(a.href);
}

const TOAST_DEFAULT_DURATION = 3200;
const TOAST_TRANSITION_DURATION = 200;

/**
 * Show a transient notification styled like Instagram's native toast.
 *
 * @param {string} message Text displayed in the toast; trimmed and required.
 * @param {{ duration?: number }} [options] `duration` is in milliseconds (default: 3200).
 */
function showToast(message, { duration = TOAST_DEFAULT_DURATION } = {}) {
    const text = String(message ?? '').trim();
    if (!text) return;

    let container = document.querySelector('.igd-toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'igd-toast-container';
        container.setAttribute('aria-live', 'polite');
        container.setAttribute('aria-atomic', 'true');
        (document.body || document.documentElement).appendChild(container);
    }

    clearTimeout(container._igdToastHideTimer);
    clearTimeout(container._igdToastRemoveTimer);

    const previousToast = container.querySelector('.igd-toast');
    if (previousToast) previousToast.remove();

    const toast = document.createElement('div');
    toast.className = 'igd-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    container.appendChild(toast);

    // Force a reflow so the entry transition plays even on rapid consecutive calls.
    toast.getBoundingClientRect();
    toast.classList.add('igd-toast--visible');

    container._igdToastHideTimer = setTimeout(
        () => {
            toast.classList.remove('igd-toast--visible');
            container._igdToastRemoveTimer = setTimeout(() => toast.remove(), TOAST_TRANSITION_DURATION);
        },
        Math.max(0, Number(duration) || 0),
    );
}

/**
 * Show a toast using Instagram's native toast system when available.
 * Falls back to `showToast()` if Instagram's internal toast API cannot be reached.
 *
 * @param {string} message Text displayed in the toast; trimmed and required.
 * @param {{ duration?: number, actionText?: string, actionHandler?: () => void }} [options]
 *   `duration` is in milliseconds (default: 3200).
 * @returns {boolean} `true` if a native Instagram toast was shown, `false` if it fell back.
 */
function showNativeIGToast(message, { duration = TOAST_DEFAULT_DURATION, actionText, actionHandler } = {}) {
    const text = String(message ?? '').trim();
    if (!text) return false;

    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const ms = Math.max(0, Number(duration) || 0);
    const toastActionText = actionText ? String(actionText) : '';
    let handled = false;

    const onResult = (event) => {
        if (event.detail?.requestId !== requestId) return;
        handled = Boolean(event.detail.handled);
    };

    let actionTimer = 0;
    let onAction = null;
    const cleanupAction = () => {
        if (!onAction) return;
        clearTimeout(actionTimer);
        window.removeEventListener('igdNativeToastAction', onAction);
        onAction = null;
    };
    if (toastActionText && typeof actionHandler === 'function') {
        onAction = (event) => {
            if (event.detail?.requestId !== requestId) return;
            cleanupAction();
            try {
                actionHandler();
            } catch (error) {
                console.log(error);
            }
        };
        window.addEventListener('igdNativeToastAction', onAction);
    }

    window.addEventListener('igdShowNativeToastResult', onResult);
    window.dispatchEvent(
        new CustomEvent('igdShowNativeToast', {
            detail: {
                requestId,
                text,
                duration: ms,
                actionText: toastActionText,
            },
        }),
    );
    window.removeEventListener('igdShowNativeToastResult', onResult);

    if (!handled) {
        cleanupAction();
        // Fallback
        showToast(text, { duration: ms });
        return false;
    }
    if (onAction) actionTimer = setTimeout(cleanupAction, Math.max(ms, 5000) + 1000);
    return true;
}

/**
 * The Instagram backend determines the maximum image resolution to return
 * based on the `wd` and `dpr` cookies.
 */
function setPreferredMediaResolutionCookies(attributes) {
    // 3840 × 2160
    const width = 3840 / 2;
    const height = 2160 / 2 - 100;
    const dpr = 2; // device pixel ratio
    Cookies.set('wd', `${width}x${height}`, attributes);
    Cookies.set('dpr', dpr, attributes);
}

/**
 * Default fetch options included with every API call to the Instagram server.
 */
function getFetchOptions() {
    return {
        headers: {
            // Hardcode variable: a="129477";f.ASBD_ID=a in JS, can be remove
            // 'x-asbd-id': '129477',
            'x-csrftoken': Cookies.get('csrftoken'),
            'x-ig-app-id': '936619743392459',
            'x-ig-www-claim': sessionStorage.getItem('www-claim-v2'),
            // 'x-instagram-ajax': '1006598911',
            'x-requested-with': 'XMLHttpRequest',
        },
        referrer: window.location.href,
        referrerPolicy: 'strict-origin-when-cross-origin',
        method: 'GET',
        mode: 'cors',
        credentials: 'include',
    };
}

function getValueByKey(obj, key) {
    if (typeof obj !== 'object' || obj === null) return null;
    const stack = [obj];
    const visited = new Set();
    while (stack.length) {
        const current = stack.pop();
        if (visited.has(current)) continue;
        visited.add(current);
        try {
            if (current[key] !== undefined) return current[key];
        } catch (error) {
            if (error.name === 'SecurityError') continue;
            console.log(error);
        }
        for (const value of Object.values(current)) {
            if (typeof value === 'object' && value !== null) {
                stack.push(value);
            }
        }
    }
    return null;
}

async function fetchProgressiveMediaBlob(url, onProgress) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Media download failed (${response.status})`);
    const total = Number(response.headers.get('content-length') || 0);
    if (!response.body) {
        const blob = await response.blob();
        onProgress?.({ stage: 'Downloading', percent: 100 });
        return blob;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;
    let lastPercent = -1;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        if (total) {
            const percent = Math.min(100, Math.round((loaded / total) * 100));
            if (percent !== lastPercent) {
                lastPercent = percent;
                onProgress?.({ stage: 'Downloading', percent });
            }
        }
    }
    onProgress?.({ stage: 'Downloading', percent: 100 });
    return new Blob(chunks, { type: response.headers.get('content-type') || '' });
}

// Track fallback metadata per download without changing the cached DASH item.
const progressiveFallbackBlobs = new WeakSet();

async function fetchBestMediaBlob(item, onProgress) {
    if (item.isVideo && videoDownloadPreferences.usesProgressive()) {
        return fetchProgressiveMediaBlob(item.url, onProgress);
    }
    if (item.isVideo && item.dash) {
        const allowFallback = videoDownloadPreferences.fallbackEnabled;
        try {
            return await muxDashMedia(item.dash, onProgress);
        } catch (error) {
            // Do not continue after cancellation or make another request on rate limits.
            if (
                !allowFallback ||
                error.name === 'AbortError' ||
                error.status === 429 ||
                /\(429\)/.test(error.message || '')
            ) {
                throw error;
            }
            onProgress?.({ stage: 'Downloading progressive fallback', percent: 0 });
            const blob = await fetchProgressiveMediaBlob(item.url, onProgress);
            progressiveFallbackBlobs.add(blob);
            return blob;
        }
    }
    return fetchProgressiveMediaBlob(item.url, onProgress);
}

function getDownloadFilenameScope(data) {
    if (Object.values(DOWNLOAD_FILENAME_SCOPES).includes(data?.type)) return data.type;
    if (Object.values(DOWNLOAD_FILENAME_SCOPES).includes(appState.currentDisplay)) return appState.currentDisplay;
    return DOWNLOAD_FILENAME_SCOPES.POST;
}

function getDownloadFilenameValues(data, item, useContainerId = false) {
    const timestamp = item?.takenAt ?? data?.date;
    const usesProgressive = item?.isVideo && videoDownloadPreferences.usesProgressive();
    const width = Number((usesProgressive ? item?.progressiveWidth : item?.width) || 0);
    const height = Number((usesProgressive ? item?.progressiveHeight : item?.height) || 0);
    const bitrate = Number(usesProgressive ? 0 : item?.videoBitrate || 0);
    const codec = String(usesProgressive ? 'h264' : item?.videoCodec || '').toLowerCase();
    let friendlyCodec = '';
    if (codec.startsWith('vp09') || codec.startsWith('vp9')) friendlyCodec = 'VP9';
    else if (codec.startsWith('av01') || codec.startsWith('av1')) friendlyCodec = 'AV1';
    else if (codec.startsWith('avc1') || codec.startsWith('avc3') || codec.startsWith('h264')) friendlyCodec = 'H264';
    else if (codec.startsWith('hev1') || codec.startsWith('hvc1') || codec.startsWith('hevc')) friendlyCodec = 'HEVC';
    else if (codec) friendlyCodec = codec.split('.')[0].toUpperCase();

    return {
        original_filename: item?.originalFilename || data?.media?.[0]?.originalFilename || '',
        username: data?.user?.username || '',
        date: downloadFilenamePreferences.formatDate(timestamp),
        title: data?.title || '',
        id: String((useContainerId ? data?.id : item?.id) || data?.id || ''),
        resolution: width && height ? `${width}x${height}` : '',
        video_bitrate:
            bitrate >= 1000000
                ? `${Number((bitrate / 1000000).toFixed(1))}Mbps`
                : bitrate
                  ? `${Math.round(bitrate / 1000)}kbps`
                  : '',
        video_codec: friendlyCodec,
    };
}

function resolveMediaFormatFromContentType(contentType) {
    const mimeType = String(contentType || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
    const formats = {
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/pjpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/avif': 'avif',
        'image/heic': 'heic',
        'image/heif': 'heif',
        'image/gif': 'gif',
        'video/mp4': 'mp4',
        'video/quicktime': 'mov',
    };
    return formats[mimeType] || null;
}

function getMediaFileName(data, item, blob) {
    if (progressiveFallbackBlobs.has(blob)) {
        item = {
            ...item,
            width: item.progressiveWidth || 0,
            height: item.progressiveHeight || 0,
            videoBitrate: 0,
            videoCodec: '',
        };
    }
    const scope = getDownloadFilenameScope(data);
    const values = getDownloadFilenameValues(data, item);
    const baseName = downloadFilenamePreferences.formatMedia(scope, values);
    const format = resolveMediaFormatFromContentType(blob?.type) || item.format;
    return `${baseName}.${format}`;
}

function getArchiveFileName(data, item = data?.media?.[0]) {
    const baseName = downloadFilenamePreferences.formatArchive(
        getDownloadFilenameScope(data),
        getDownloadFilenameValues(data, item, true),
    );
    return `${baseName}.zip`;
}

function getUniqueArchiveEntryName(fileName, usedNames) {
    let candidate = fileName;
    let suffix = 2;
    const dotIndex = fileName.lastIndexOf('.');
    const baseName = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
    const extension = dotIndex > 0 ? fileName.slice(dotIndex) : '';
    while (usedNames.has(candidate.toLowerCase())) candidate = `${baseName}_${suffix++}${extension}`;
    usedNames.add(candidate.toLowerCase());
    return candidate;
}

function isValidJson(string) {
    try {
        JSON.parse(string);
        return true;
    } catch {
        return false;
    }
}

function getFbDtsg() {
    for (const script of document.scripts) {
        const text = script.textContent || '';

        const match =
            text.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/) || text.match(/"dtsg":\s*\{\s*"token":"([^"]+)"/);

        if (match) {
            return match[1];
        }
    }

    return null;
}
