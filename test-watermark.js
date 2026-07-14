const fs = require('fs');
const path = require('path');

// 模拟浏览器环境
const { createCanvas, loadImage, Image } = require('canvas');

// 提取 watermark.js 中的核心逻辑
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

function detectWatermarkConfig(imageWidth, imageHeight) {
    if (imageWidth > 1500 ) {
        return { logoWidth: 95, logoHeight: 96, marginRight: 193, marginBottom: 192 };
    }else if (imageWidth < 1025 ) {
        return { logoWidth: 37, logoHeight: 37, marginRight: 23, marginBottom: 23 };
    } else {
        return { logoWidth: 48, logoHeight: 48, marginRight: 32, marginBottom: 32 };
    }
}

function calculateWatermarkPosition(imageWidth, imageHeight, config) {
    const { logoWidth, logoHeight, marginRight, marginBottom } = config;
    console.log(imageWidth,imageHeight,config)
    return {
        x: imageWidth - marginRight - logoWidth,
        y: imageHeight - marginBottom - logoHeight,
        width: logoWidth,
        height: logoHeight
    };
}

class WatermarkEngineNode {
    constructor(bgCaptures) {
        this.bgCaptures = bgCaptures;
        this.alphaMaps = {};
    }

    static async create() {
        const bg48Path = path.join(__dirname, 'images', 'bg_48.png');
        const bg37Path = path.join(__dirname, 'images', 'bg_37.png');
        const bg96Path = path.join(__dirname, 'images', 'bg_95_96.png');

        const [bg48, bg37, bg96] = await Promise.all([
            loadImage(bg48Path),
            loadImage(bg37Path),
            loadImage(bg96Path)
        ]);

        return new WatermarkEngineNode({ bg37, bg48, bg96 });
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

        const canvas = createCanvas(width, height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bgImage, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const alphaMap = calculateAlphaMap(imageData);
        this.alphaMaps[cacheKey] = alphaMap;
        return alphaMap;
    }

    async removeWatermarkFromImage(imagePath, outputPath) {
        console.log(`[测试] 开始处理图片: ${imagePath}`);

        if (!fs.existsSync(imagePath)) {
             console.error(`[测试] 错误: 找不到输入图片 ${imagePath}`);
             console.log(`[测试] 请在项目根目录下放置一张名为 test-image.png 的带水印图片再试。`);
             return;
        }

        const originalImage = await loadImage(imagePath);

        // 2. Remove Watermark
        console.log(`[Process] 正在去除水印...`);
        const canvas = createCanvas(originalImage.width, originalImage.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(originalImage, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

        const config = detectWatermarkConfig(canvas.width, canvas.height);
        console.log(`[测试] 检测到的水印配置: ${JSON.stringify(config)}`);

        const position = calculateWatermarkPosition(canvas.width, canvas.height, config);
        console.log(`[测试] 水印位置: ${JSON.stringify(position)}`);

        const alphaMap = await this.getAlphaMap(config.logoWidth, config.logoHeight);
        console.log(`[测试] 成功生成 alphaMap, 大小: ${alphaMap.length}`);

        removeWatermark(imageData, alphaMap, position);
        ctx.putImageData(imageData, 0, 0);

        const buffer = canvas.toBuffer('image/png');
        fs.writeFileSync(outputPath, buffer);

        console.log(`[测试] ✅ 处理完成！已保存到: ${outputPath}`);
    }
}

// 运行测试
async function runTest() {
    try {
        console.log('--- 启动去水印本地测试 ---');

        // 确保安装了 canvas 库
        try {
            require.resolve('canvas');
        } catch (e) {
            console.error('错误: 需要安装 canvas 库来模拟浏览器环境。');
            console.error('请运行: npm install canvas');
            process.exit(1);
        }

        const engine = await WatermarkEngineNode.create();

        const inputPath = path.join(__dirname, 'test-image.png'); // 输入图片路径
        const outputPath = path.join(__dirname, 'test-image-result.png'); // 输出图片路径

        if (fs.existsSync(inputPath)) {
            await engine.removeWatermarkFromImage(inputPath, outputPath);
        }

        const inputPath1 = path.join(__dirname, 'test-image1.png'); // 输入图片路径
        const outputPath1 = path.join(__dirname, 'test-image-result1.png'); // 输出图片路径

        if (fs.existsSync(inputPath1)) {
            await engine.removeWatermarkFromImage(inputPath1, outputPath1);
        }

    } catch (error) {
        console.error('测试运行失败:', error);
    }
}

runTest();
