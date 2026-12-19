const IG_GRAPHQL_QUERY_POST_DOC_ID = '40696356010007768';

/**
 * Convert `DEw5zA4pybv` to `3544587101035505391`
 */
function convertToPostId(shortcode) {
    let id = BigInt(0);
    for (let i = 0; i < shortcode.length; i++) {
        let char = shortcode[i];
        id = id * BigInt(64) + BigInt(IG_SHORTCODE_ALPHABET.indexOf(char));
    }
    return id.toString(10);
}

/**
 * Convert `3544587101035505391` to `DEw5zA4pybv`
 */
function convertToShortcode(postId) {
    let id = BigInt(postId);
    let shortcode = '';
    while (id > BigInt(0)) {
        const remainder = id % BigInt(64);
        shortcode = IG_SHORTCODE_ALPHABET[Number(remainder)] + shortcode;
        id = id / BigInt(64);
        id = id - (id % BigInt(1));
    }
    return shortcode;
}

// Firefox content scripts cannot await the page-owned promise returned by
// navigator.locks.request (Xray vision), so only use Web Locks where that works.
// Detect Firefox by URL scheme: Chrome 148+ also exposes `browser` in content scripts.
const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension://');
const canUseWebLocks = !isFirefox && typeof navigator.locks?.request === 'function';
let resolutionRequestQueue = Promise.resolve();

// Path-specific cookies take precedence over Instagram's site-wide display values.
// Serialize matching requests so cleanup cannot race the next fetch.
async function fetchPostWithResolution(apiURL, options) {
    const scope = { path: apiURL.pathname, secure: true };
    const request = async () => {
        try {
            // Expire automatically if the tab closes before cleanup.
            setPreferredMediaResolutionCookies({ ...scope, expires: new Date(Date.now() + 20000) });
            return await fetch(apiURL.href, options);
        } finally {
            Cookies.remove('wd', scope);
            Cookies.remove('dpr', scope);
        }
    };
    if (canUseWebLocks) return navigator.locks.request(`igd:resolution:${scope.path}`, request);
    const queued = resolutionRequestQueue.then(request, request);
    resolutionRequestQueue = queued.catch(() => {});
    return queued;
}

async function getPostPhotosFromGraphqlAPI(shortcode) {
    const apiURL = new URL('/api/graphql', IG_BASE_URL);
    const fetchOptions = getFetchOptions();
    fetchOptions['method'] = 'POST';
    fetchOptions.headers['content-type'] = 'application/x-www-form-urlencoded';
    fetchOptions.headers['x-fb-friendly-name'] = 'PolarisPostActionLoadPostQueryShortcodeQuery';
    fetchOptions.body = new URLSearchParams({
        fb_dtsg: getFbDtsg(),
        fb_api_caller_class: 'RelayModern',
        fb_api_req_friendly_name: 'PolarisPostActionLoadPostQueryShortcodeQuery',
        doc_id: IG_GRAPHQL_QUERY_POST_DOC_ID,
        variables: JSON.stringify({
            shortcode,
            __relay_internal__pv__PolarisLinksInMediaEnabledrelayprovider: true,
            __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: false,
        }),
        server_timestamps: true,
    }).toString();
    try {
        const response = await fetchPostWithResolution(apiURL, fetchOptions);
        const json = await response.json();
        return json.data['xdt_api__v1__media__shortcode__web_info'].items[0];
    } catch (error) {
        console.log(error);
        return null;
    }
}

async function getPostPhotosFromMediaInfoAPI(mediaId) {
    const apiURL = new URL(`/api/v1/media/${mediaId}/info/`, IG_BASE_URL);
    try {
        const response = await fetchPostWithResolution(apiURL, getFetchOptions());
        const json = await response.json();
        return json.items?.[0] ?? null;
    } catch (error) {
        console.log(error);
        return null;
    }
}

/**
 * The GraphQL post query sometimes returns items with empty `image_versions2.candidates`
 * (and no `video_versions`), so the media URL is missing.
 */
function hasMissingMediaUrls(item) {
    const items = item['carousel_media'] ?? [item];
    return items.some((media) => !extractMediaData(media));
}

async function downloadPostPhotos(shortcode = appState.current.shortcode) {
    if (!shortcode) return null;
    let json = await getPostPhotosFromGraphqlAPI(shortcode);
    const mediaId = json?.pk ?? convertToPostId(shortcode);
    if (!json || hasMissingMediaUrls(json)) {
        json = (await getPostPhotosFromMediaInfoAPI(mediaId)) ?? json;
    }
    if (!json) return null;
    const data = {
        type: DOWNLOAD_FILENAME_SCOPES.POST,
        id: String(json.pk ?? convertToPostId(shortcode)),
        date: json['taken_at'],
        title: json.caption?.text?.split('\n')[0] || '',
        user: {
            username: json.user['username'],
        },
        media: [],
    };
    if (json['carousel_media']) data.media = json['carousel_media'].map(extractMediaData).filter(Boolean);
    else {
        const media = extractMediaData(json);
        if (media) data.media.push(media);
    }
    return data;
}
