// Workers bundle: sharp is native and cannot run here. services/imageOptimize.ts returns the
// original bytes when sharp throws, so uploads are stored as sent.
function sharp(): never {
  throw new Error("sharp is not available on Cloudflare Workers");
}
export default sharp;
