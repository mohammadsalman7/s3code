const { S3Client, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { pipeline } = require("stream");
const { promisify } = require("util");
const child_process = require("child_process");
const fs = require("fs");
const path = require("path");
const archiver = require("archiver");

const streamPipeline = promisify(pipeline);
const s3 = new S3Client();
const TMP_DIR = "/tmp";

// Download file from S3
async function downloadFromS3(bucket, key, destPath) {
  const out = fs.createWriteStream(destPath);
  const resp = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  await streamPipeline(resp.Body, out);
  return destPath;
}

// Run shell commands (LibreOffice, Poppler, Ghostscript)
function execCmd(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = child_process.spawn(cmd, args, { stdio: "inherit", ...opts });
    p.on("error", reject);
    p.on("exit", code => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}

// Upload result to S3 and return signed URL
async function uploadToS3(bucket, key, filePath) {
  const body = fs.createReadStream(filePath);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
}

exports.handler = async event => {
  try {
    const body = typeof event.body === "string" ? JSON.parse(event.body) : event;
    
    // START REPLACEMENT
    const { sourceKey, output } = body;
    const sourceBucket = process.env.UPLOAD_BUCKET;
    const destBucket = process.env.DOWNLOAD_BUCKET;
    // END REPLACEMENT

    if (!sourceBucket || !sourceKey || !output) {
      return { statusCode: 400, body: "Missing required fields" };
    }

    const base = path.basename(sourceKey);
    const inputPath = path.join(TMP_DIR, base);
    await downloadFromS3(sourceBucket, sourceKey, inputPath);

    let resultUrl;

    // DOCX -> PDF
    if (/\.docx?$/i.test(sourceKey) && output === "pdf") {
      await execCmd("libreoffice", ["--headless", "--convert-to", "pdf", "--outdir", TMP_DIR, inputPath]);
      const outPdf = path.join(TMP_DIR, base.replace(/\.[^.]+$/, ".pdf"));
      const outKey = `converted/${Date.now()}-${path.basename(outPdf)}`;
      resultUrl = await uploadToS3(destBucket, outKey, outPdf);
    }

    // PDF -> PNG
    else if (/\.pdf$/i.test(sourceKey) && output === "png") {
      const outPrefix = path.join(TMP_DIR, "out");
      await execCmd("pdftoppm", ["-png", inputPath, outPrefix]);

      const files = fs.readdirSync(TMP_DIR).filter(f => f.startsWith("out") && f.endsWith(".png"));

      if (files.length === 1) {
        const outFile = path.join(TMP_DIR, files[0]);
        const outKey = `converted/${Date.now()}-${files[0]}`;
        resultUrl = await uploadToS3(destBucket, outKey, outFile);
      } else {
        const zipPath = path.join(TMP_DIR, `pages-${Date.now()}.zip`);
        await new Promise((resolve, reject) => {
          const output = fs.createWriteStream(zipPath);
          const archive = archiver("zip");
          output.on("close", resolve);
          archive.on("error", reject);
          archive.pipe(output);
          for (const f of files) archive.file(path.join(TMP_DIR, f), { name: f });
          archive.finalize();
        });
        const outKey = `converted/${Date.now()}-pages.zip`;
        resultUrl = await uploadToS3(destBucket, outKey, zipPath);
      }
    }

    // Unsupported
    else {
      return { statusCode: 400, body: "Unsupported conversion type" };
    }

    return {
      statusCode: 200,
      body: JSON.stringify({ url: resultUrl })
    };
  } catch (err) {
    console.error(err);
    return { statusCode: 500, body: String(err) };
  }
};
