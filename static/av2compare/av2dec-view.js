/*
 * AV2 in-browser decode helpers.
 *
 * Two decoders, one API:
 *   createAV2Decoder()    -> the in-repo hobby-av2 decoder (av2dec.wasm). Decodes
 *                            hobby-av2's own bitstream subset.
 *   createAVMRefDecoder() -> the upstream AOMedia AVM reference decoder
 *                            (avmref.wasm). Decodes the full AV2 tool set that
 *                            avmenc emits.
 *
 * For a genuine side-by-side, decode the hobby-av2 stream with the hobby
 * decoder and the avmenc stream with the reference decoder.
 *
 *   const hobby = await createAV2Decoder();
 *   await hobby.decodeToCanvas(hobbyBytes, canvasA);
 *   const ref = await createAVMRefDecoder();
 *   await ref.decodeToCanvas(avmBytes, canvasB);
 *
 * Each module is single-instance and single-frame: decode + paint runs
 * synchronously in the wasm heap, so await one decode before the next on the
 * same decoder.
 */
import AV2Decoder    from "./dist/av2dec.js";
import AVMRefDecoder from "./dist/avmref.js";

// Generic factory: `prefix` selects the C symbol namespace ("av2_wasm" or
// "avm_ref"), `Module` is the emscripten factory.
async function makeDecoder(Module, prefix) {
    const mod = await Module();
    const _decode  = mod.cwrap(prefix + "_decode",  "number", ["number", "number"]);
    const _width   = mod.cwrap(prefix + "_width",   "number", []);
    const _height  = mod.cwrap(prefix + "_height",  "number", []);
    const _rgba    = mod.cwrap(prefix + "_rgba",    "number", []);
    const _release = mod.cwrap(prefix + "_release", null,     []);

    function decode(bytes) {
        const n = bytes.byteLength;
        const ptr = mod._malloc(n);
        mod.HEAPU8.set(bytes, ptr);
        const rc = _decode(ptr, n);
        mod._free(ptr);
        if (rc !== 0) throw new Error(prefix + " decode failed (rc=" + rc + ")");

        const w = _width(), h = _height();
        const rgbaPtr = _rgba();
        // Copy out of the wasm heap; the view can move if memory grows later.
        const out = new Uint8ClampedArray(mod.HEAPU8.subarray(rgbaPtr, rgbaPtr + w * h * 4));
        _release();
        return { width: w, height: h, data: out };
    }

    async function decodeToCanvas(bytes, canvas) {
        const { width, height, data } = decode(bytes);
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
        return { width, height };
    }

    return { decode, decodeToCanvas };
}

export function createAV2Decoder()    { return makeDecoder(AV2Decoder,    "av2_wasm"); }
export function createAVMRefDecoder() { return makeDecoder(AVMRefDecoder, "avm_ref"); }
