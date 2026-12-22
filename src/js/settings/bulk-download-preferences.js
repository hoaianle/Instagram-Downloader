const BULK_DOWNLOAD_MODES = Object.freeze({
    ZIP: 'zip',
    FILES: 'files',
});
const BULK_DOWNLOAD_MODE_STORAGE_KEY = 'instagramDownloaderBulkDownloadMode';

/**
 * Preference for how multiple media items are saved.
 *
 * The download implementations can read this later to choose between a single
 * ZIP archive and one file per media item.
 */
const bulkDownloadPreferences = Object.freeze(
    (() => {
        function getSavedMode() {
            try {
                const savedMode = localStorage.getItem(BULK_DOWNLOAD_MODE_STORAGE_KEY);
                return Object.values(BULK_DOWNLOAD_MODES).includes(savedMode) ? savedMode : BULK_DOWNLOAD_MODES.ZIP;
            } catch (error) {
                return BULK_DOWNLOAD_MODES.ZIP;
            }
        }

        let mode = getSavedMode();

        return {
            get mode() {
                return mode;
            },
            setMode(value) {
                if (!Object.values(BULK_DOWNLOAD_MODES).includes(value) || value === mode) return;
                mode = value;
                try {
                    localStorage.setItem(BULK_DOWNLOAD_MODE_STORAGE_KEY, mode);
                } catch (error) {
                    console.log(error);
                }
                window.dispatchEvent(new CustomEvent('bulkDownloadModeChange', { detail: { mode } }));
            },
            usesZip() {
                return mode === BULK_DOWNLOAD_MODES.ZIP;
            },
            usesSeparateFiles() {
                return mode === BULK_DOWNLOAD_MODES.FILES;
            },
        };
    })(),
);
