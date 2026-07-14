/**
 * Watermark removal library for Nano-Banana-Flow
 * Integrated from gemini-watermark-remover core logic
 */

const WatermarkLib = (function() {
    // --- alphaMap.js ---
    function calculateAlphaMap(bgCaptureImageData) {
        const { width, height, data } = bgCaptureImageData;
        const alphaMap = new Float32Array(width * height);
        for (let i = 0; i < alphaMap.length; i++) {
            const idx = i * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const maxChannel = Math.max(r, g, b);
            alphaMap[i] = maxChannel / 255.0;
        }
        return alphaMap;
    }

    // --- blendModes.js ---
    const ALPHA_THRESHOLD = 0.002;
    const MAX_ALPHA = 0.99;
    const LOGO_VALUE = 255;

    function removeWatermark(imageData, alphaMap, position) {
        const { x, y, width, height } = position;
        const restoredData = new Uint8ClampedArray(imageData.data);

        for (let row = 0; row < height; row++) {
            for (let col = 0; col < width; col++) {
                const px = x + col;
                const py = y + row;
                if (px < 0 || px >= imageData.width || py < 0 || py >= imageData.height) continue;

                const imgIdx = (py * imageData.width + px) * 4;
                const alphaIdx = row * width + col;
                let alpha = alphaMap[alphaIdx];
                if (alpha < ALPHA_THRESHOLD) continue;
                alpha = Math.min(alpha, MAX_ALPHA);
                const oneMinusAlpha = 1.0 - alpha;
                for (let c = 0; c < 3; c++) {
                    const watermarked = imageData.data[imgIdx + c];
                    const original = (watermarked - alpha * LOGO_VALUE) / oneMinusAlpha;
                    restoredData[imgIdx + c] = Math.max(0, Math.min(255, Math.round(original)));
                }
            }
        }

        // Apply edge feathering to transition pixels (alpha between 0.05 and 0.85)
        for (let row = 0; row < height; row++) {
            for (let col = 0; col < width; col++) {
                const px = x + col;
                const py = y + row;
                if (px < 1 || px >= imageData.width - 1 || py < 1 || py >= imageData.height - 1) continue;

                const alphaIdx = row * width + col;
                const alpha = alphaMap[alphaIdx];

                if (alpha >= 0.05 && alpha <= 0.85) {
                    const imgIdx = (py * imageData.width + px) * 4;
                    let sumR = 0, sumG = 0, sumB = 0;
                    let count = 0;

                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) {
                            const npx = px + dx;
                            const npy = py + dy;
                            const ncol = col + dx;
                            const nrow = row + dy;

                            let nAlpha = 0;
                            if (ncol >= 0 && ncol < width && nrow >= 0 && nrow < height) {
                                nAlpha = alphaMap[nrow * width + ncol];
                            }

                            if (nAlpha < 0.05) {
                                const nIdx = (npy * imageData.width + npx) * 4;
                                sumR += restoredData[nIdx];
                                sumG += restoredData[nIdx + 1];
                                sumB += restoredData[nIdx + 2];
                                count++;
                            }
                        }
                    }

                    if (count > 0) {
                        const bgR = sumR / count;
                        const bgG = sumG / count;
                        const bgB = sumB / count;

                        // Blend restored color with neighboring background color based on alpha
                        const blendFactor = 0.5 * (1.0 - alpha);
                        restoredData[imgIdx] = Math.round(restoredData[imgIdx] * (1 - blendFactor) + bgR * blendFactor);
                        restoredData[imgIdx + 1] = Math.round(restoredData[imgIdx + 1] * (1 - blendFactor) + bgG * blendFactor);
                        restoredData[imgIdx + 2] = Math.round(restoredData[imgIdx + 2] * (1 - blendFactor) + bgB * blendFactor);
                    }
                }
            }
        }

        // Copy back to original image buffer
        for (let i = 0; i < imageData.data.length; i++) {
            imageData.data[i] = restoredData[i];
        }
    }

    // // --- watermarkEngine.js helpers ---
    // function detectWatermarkConfig(imageWidth, imageHeight) {
    //     if (imageWidth > 1024 && imageHeight > 1024) {
    //         return { logoSize: 96, marginRight: 64, marginBottom: 64 };
    //     } else {
    //         return { logoSize: 48, marginRight: 32, marginBottom: 32 };
    //     }
    // }
    // --- watermarkEngine.js helpers ---
    function detectWatermarkConfig(imageWidth, imageHeight) {
        if (imageWidth > 1500 ) {
            return { logoWidth: 95, logoHeight: 96, marginRight: 193, marginBottom: 192 };
        } else if (imageWidth < 1025 ) {
            return { logoWidth: 37, logoHeight: 37, marginRight: 23, marginBottom: 23 };
        } else {
            return { logoWidth: 48, logoHeight: 48, marginRight: 32, marginBottom: 32 };
        }
    }

    function calculateWatermarkPosition(imageWidth, imageHeight, config) {
        const { logoWidth, logoHeight, marginRight, marginBottom } = config;
        return {
            x: imageWidth - marginRight - logoWidth,
            y: imageHeight - marginBottom - logoHeight,
            width: logoWidth,
            height: logoHeight
        };
    }

    class WatermarkEngine {
        constructor(bgCaptures) {
            this.bgCaptures = bgCaptures;
            this.alphaMaps = {};
        }

        static async create() {
            const bg48 = new Image();
            const bg37 = new Image();
            const bg96 = new Image();

            // Use chrome.runtime.getURL to load assets from the extension
            const bg48Path = chrome.runtime.getURL('images/bg_48.png');
            const bg37Path = chrome.runtime.getURL('images/bg_37.png');
            const bg96Path = chrome.runtime.getURL('images/bg_95_96.png');

            await Promise.all([
                new Promise((resolve, reject) => {
                    bg48.onload = resolve;
                    bg48.onerror = () => reject(new Error('Failed to load bg_48.png'));
                    bg48.src = bg48Path;
                }),
                new Promise((resolve, reject) => {
                    bg37.onload = resolve;
                    bg37.onerror = () => reject(new Error('Failed to load bg_37.png'));
                    bg37.src = bg37Path;
                }),
                new Promise((resolve, reject) => {
                    bg96.onload = resolve;
                    bg96.onerror = () => reject(new Error('Failed to load bg_96.png'));
                    bg96.src = bg96Path;
                })
            ]);

            return new WatermarkEngine({ bg37, bg48, bg96 });
        }

        async getAlphaMap(width, height) {
            const cacheKey = `${width}x${height}`;
            if (this.alphaMaps[cacheKey]) return this.alphaMaps[cacheKey];

            let bgImage;
            if (width === 37 && height === 37) {
                bgImage = this.bgCaptures.bg37;
            } else if (width === 48 && height === 48) {
                bgImage = this.bgCaptures.bg48;
            } else {
                bgImage = this.bgCaptures.bg96;
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(bgImage, 0, 0, width, height);
            const imageData = ctx.getImageData(0, 0, width, height);
            const alphaMap = calculateAlphaMap(imageData);
            this.alphaMaps[cacheKey] = alphaMap;
            return alphaMap;
        }

        async removeWatermarkFromImage(image) {
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const config = detectWatermarkConfig(canvas.width, canvas.height);
            const position = calculateWatermarkPosition(canvas.width, canvas.height, config);
            const alphaMap = await this.getAlphaMap(config.logoWidth, config.logoHeight);
            removeWatermark(imageData, alphaMap, position);
            ctx.putImageData(imageData, 0, 0);
            return canvas;
        }
    }

    return { WatermarkEngine };
})();

// Re-export for easier use in content.js
if (typeof window !== 'undefined') {
    window.WatermarkEngine = WatermarkLib.WatermarkEngine;
} else {
    // Also attach to global context so that the background/popup/etc. can find it
    this.WatermarkEngine = WatermarkLib.WatermarkEngine;
}
