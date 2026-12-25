/**
 * FmapReader.js — Pure ES Module reader and validator for FMAP v0.1 offline map packages.
 * Works identically in browser (offline fetch / FileReader) and Node.js.
 */

export const FMAP_FORMAT = "FMAP";
export const FMAP_VERSION = "0.1";

function base64ToUint8Array(b64) {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Decode DEM Int16 base64 array into Float32Array of elevation meters.
 */
export function decodeDem(dem) {
  if (!dem || !dem.data || !dem.cols || !dem.rows) {
    throw new Error("FMAP: invalid DEM section");
  }
  if (dem.encoding !== "int16_le_base64") {
    throw new Error(`FMAP: unsupported DEM encoding "${dem.encoding}"`);
  }
  const bytes = base64ToUint8Array(dem.data);
  const expectedBytes = dem.cols * dem.rows * 2;
  if (bytes.byteLength !== expectedBytes) {
    throw new Error(`FMAP: DEM byte length mismatch (got ${bytes.byteLength}, expected ${expectedBytes})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scale = dem.scale || 1;
  const count = dem.cols * dem.rows;
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    heights[i] = view.getInt16(i * 2, true) / scale;
  }
  return heights;
}

/**
 * Verify SHA-256 checksum of FMAP envelope if WebCrypto or Node crypto is available.
 */
export async function verifyChecksum(rawObj) {
  if (!rawObj.checksum || !rawObj.checksum.startsWith("sha256:")) {
    return { checked: false, valid: true, reason: "no checksum field" };
  }
  const expected = rawObj.checksum.slice("sha256:".length);
  const { format, version, checksum, ...payload } = rawObj;
  const canonical = JSON.stringify(payload);

  if (typeof crypto !== "undefined" && crypto.subtle) {
    const data = new TextEncoder().encode(canonical);
    const hashBuf = await crypto.subtle.digest("SHA-256", data);
    const hex = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return { checked: true, valid: hex === expected, expected, actual: hex };
  }
  return { checked: false, valid: true, reason: "crypto.subtle unavailable" };
}

/**
 * Parse and validate an FMAP v0.1 JSON string or object.
 */
export async function parseFmap(input, { verifyHash = true } = {}) {
  const obj = typeof input === "string" ? JSON.parse(input) : input;
  if (!obj || typeof obj !== "object") {
    throw new Error("FMAP: payload must be a JSON object");
  }
  if (obj.format !== FMAP_FORMAT) {
    throw new Error(`FMAP: invalid format "${obj.format}" (expected "${FMAP_FORMAT}")`);
  }
  if (obj.version !== FMAP_VERSION) {
    throw new Error(`FMAP: unsupported version "${obj.version}" (expected "${FMAP_VERSION}")`);
  }
  if (!obj.meta?.id || !obj.bounds || !obj.projection || !obj.dem) {
    throw new Error("FMAP: missing required sections (meta, bounds, projection, dem)");
  }

  let checksumResult = { checked: false, valid: true };
  if (verifyHash) {
    checksumResult = await verifyChecksum(obj);
    if (checksumResult.checked && !checksumResult.valid) {
      throw new Error(`FMAP: checksum mismatch (expected ${checksumResult.expected}, got ${checksumResult.actual})`);
    }
  }

  const heights = decodeDem(obj.dem);
  return {
    format: obj.format,
    version: obj.version,
    checksum: obj.checksum,
    checksumResult,
    meta: obj.meta,
    bounds: obj.bounds,
    projection: obj.projection,
    dem: {
      cols: obj.dem.cols,
      rows: obj.dem.rows,
      minM: obj.dem.minM,
      maxM: obj.dem.maxM,
      zoom: obj.dem.zoom,
      heights,
    },
    hexGrid: obj.hexGrid || null,
    vectors: obj.vectors || {},
    campaign: obj.campaign || null,
    scenario: obj.scenario || null,
  };
}
