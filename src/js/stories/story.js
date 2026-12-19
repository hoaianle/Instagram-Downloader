const IG_GRAPHQL_SEARCHBOX_PREFECTHABLE_QUERY_DOC_ID = '27706427925724183';
const IG_GRAPHQL_STORIES_REELS_QUERY_DOC_ID = '29558612610465144';
const IG_GRAPHQL_STORIES_HIGHLIGHTS_QUERY_DOC_ID = '40631930563117703';

function getUserIdFromLoadedStory(username) {
    return new Promise((resolve) => {
        const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => finish(''), 800);
        function finish(id) {
            clearTimeout(timer);
            window.removeEventListener('igdStoryOwnerResult', onResult);
            resolve(id);
        }
        function onResult(event) {
            const detail = event.detail;
            if (detail?.requestId !== requestId || detail.username !== username) return;
            const id = String(detail.id ?? '');
            finish(/^\d+$/.test(id) ? id : '');
        }
        window.addEventListener('igdStoryOwnerResult', onResult);
        window.dispatchEvent(new CustomEvent('igdRequestStoryOwner', { detail: { username, requestId } }));
    });
}

async function getUserIdFromGraphqlAPI(username) {
    const query = String(username || appState.current.username || '').trim();
    if (!query) return '';
    if (appCache.userIdsCache.has(query)) {
        const id = appCache.userIdsCache.get(query);
        return id;
    }
    const loadedId = await getUserIdFromLoadedStory(query);
    if (loadedId) {
        appCache.userIdsCache.set(query, loadedId);
        return loadedId;
    }
    try {
        const apiURL = new URL('/api/graphql', IG_BASE_URL);
        const fetchOptions = getFetchOptions();
        fetchOptions['method'] = 'POST';
        fetchOptions.headers['content-type'] = 'application/x-www-form-urlencoded';
        fetchOptions.headers['x-fb-friendly-name'] = 'PolarisSearchBoxRefetchableQuery';
        fetchOptions.body = new URLSearchParams({
            fb_dtsg: getFbDtsg(),
            fb_api_caller_class: 'RelayModern',
            fb_api_req_friendly_name: 'PolarisSearchBoxRefetchableQuery',
            doc_id: IG_GRAPHQL_SEARCHBOX_PREFECTHABLE_QUERY_DOC_ID,
            variables: JSON.stringify({
                data: {
                    context: 'blended',
                    include_reel: 'true',
                    query,
                    rank_token: '',
                    search_surface: 'web_top_search',
                },
                hasQuery: true,
            }),
            server_timestamps: true,
        }).toString();
        const respone = await fetch(apiURL.href, fetchOptions);
        if ([401, 403, 429].includes(respone.status)) return '';
        if (!respone.ok) throw new Error(`User search failed (${respone.status})`);
        const json = await respone.json();
        const users = json.data?.['xdt_api__v1__fbsearch__topsearch_connection']?.users ?? [];
        const exactIds = new Set(
            users
                .filter((item) => item?.user?.username?.toLowerCase() === query.toLowerCase())
                .map(({ user }) => String(user.id ?? user.pk ?? ''))
                .filter((id) => /^\d+$/.test(id)),
        );
        if (exactIds.size === 1) {
            const [id] = exactIds;
            appCache.userIdsCache.set(query, id);
            return id;
        }
    } catch (error) {
        console.log(error);
    }
    return '';
}

async function getStoryPhotosFromGraphqlAPI(userId) {
    try {
        setPreferredMediaResolutionCookies();
        const apiURL = new URL('/api/graphql', IG_BASE_URL);
        const fetchOptions = getFetchOptions();
        fetchOptions['method'] = 'POST';
        fetchOptions.headers['content-type'] = 'application/x-www-form-urlencoded';
        fetchOptions.headers['x-fb-friendly-name'] = 'PolarisStoriesV3ReelPageGalleryQuery';
        fetchOptions.body = new URLSearchParams({
            fb_dtsg: getFbDtsg(),
            fb_api_caller_class: 'RelayModern',
            fb_api_req_friendly_name: 'PolarisStoriesV3ReelPageGalleryQuery',
            doc_id: IG_GRAPHQL_STORIES_REELS_QUERY_DOC_ID,
            variables: JSON.stringify({
                initial_reel_id: userId,
                reel_ids: [userId],
                first: 3,
                last: 2,
                __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: true,
                __relay_internal__pv__PolarisLegalReportEnabledrelayprovider: false,
            }),
            server_timestamps: true,
        }).toString();
        const respone = await fetch(apiURL.href, fetchOptions);
        const json = await respone.json();
        return json.data?.['xdt_api__v1__feed__reels_media__connection']?.edges?.[0]?.node ?? null;
    } catch (error) {
        console.log(error);
        return null;
    }
}

async function getHighlightStory(highlightsId) {
    try {
        setPreferredMediaResolutionCookies();
        const apiURL = new URL('/api/graphql', IG_BASE_URL);
        const fetchOptions = getFetchOptions();
        fetchOptions['method'] = 'POST';
        fetchOptions.headers['content-type'] = 'application/x-www-form-urlencoded';
        fetchOptions.headers['x-fb-friendly-name'] = 'PolarisStoriesV3HighlightsPageQuery';
        fetchOptions.body = new URLSearchParams({
            fb_dtsg: getFbDtsg(),
            fb_api_caller_class: 'RelayModern',
            fb_api_req_friendly_name: 'PolarisStoriesV3HighlightsPageQuery',
            doc_id: IG_GRAPHQL_STORIES_HIGHLIGHTS_QUERY_DOC_ID,
            variables: JSON.stringify({
                initial_reel_id: `highlight:${highlightsId}`,
                reel_ids: [`highlight:${highlightsId}`],
                first: 3,
                last: 2,
                __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: true,
                __relay_internal__pv__PolarisLegalReportEnabledrelayprovider: false,
            }),
            server_timestamps: true,
        }).toString();
        const respone = await fetch(apiURL.href, fetchOptions);
        const json = await respone.json();
        return json.data?.['xdt_api__v1__feed__reels_media__connection']?.edges?.[0]?.node ?? null;
    } catch (error) {
        console.log(error);
        return null;
    }
}

async function downloadStoryPhotos(type = 'stories') {
    let json = null;
    if (type === 'highlights') {
        if (!appState.current.highlights) return null;
        json = await getHighlightStory(appState.current.highlights);
    } else {
        const username = String(appState.current.username || '').trim();
        const userId = await getUserIdFromGraphqlAPI(username);
        if (!userId) return null;
        json = await getStoryPhotosFromGraphqlAPI(userId);
        if (json?.user?.username?.toLowerCase() !== username.toLowerCase()) return null;
    }
    if (!json?.items?.length) return null;
    const data = {
        type: type === 'highlights' ? DOWNLOAD_FILENAME_SCOPES.HIGHLIGHTS : DOWNLOAD_FILENAME_SCOPES.STORIES,
        id: String(
            type === 'highlights' ? appState.current.highlights : (json.id ?? json.user?.pk ?? json.user?.pk_id ?? ''),
        ),
        date: json.items[0]['taken_at'],
        title: type === 'highlights' ? json.title || json.reel_title || '' : '',
        user: {
            username: json.user['username'],
        },
        media: [],
    };
    json.items.forEach((item) => {
        const media = extractMediaData(item);
        if (media) data.media.push(media);
    });
    return data;
}
