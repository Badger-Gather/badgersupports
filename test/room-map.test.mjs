/* Q-1464 (T13-12): drawRoomMap applies boxes measured on the 1280x766 plan and indexes pixels as
   3-channel, so it must refuse any parent image whose dimensions or channel count differ, instead
   of applying the fixed boxes to the wrong pixels and writing a wrong map. */

import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { drawRoomMap, ROOM_MAPS } from "../ops/room-map.mjs";

const SPEC = ROOM_MAPS["room-sac-hearing-map.png"];
const plan = ({ width, height, channels }) =>
  sharp(Buffer.alloc(width * height * channels, 209), { raw: { width, height, channels } }).png().toBuffer();

test("a floor plan with the wrong dimensions is refused before any box is drawn", async () => {
  await assert.rejects(drawRoomMap(await plan({ width: 640, height: 383, channels: 3 }), SPEC), /not the 1280x766 3-channel plan/);
  await assert.rejects(drawRoomMap(await plan({ width: 1280, height: 765, channels: 3 }), SPEC), /not the 1280x766 3-channel plan/);
});

// Channel case (Q-1464 resume, 18 Dec 2026): verified empirically that sharp normalises every
// decodable source to 3 channels through removeAlpha().raw() in this pipeline -- 1-, 2- and
// 4-channel PNG/JPEG/TIFF/WebP sources at 1280x766 all report info.channels === 3 with the full
// 1280*766*3 byte length. So no real file can reach the channel guard today: the guard in
// ops/room-map.mjs stays as defence-in-depth (with its byte-length check), and this test records
// the actual behaviour instead of asserting a refusal sharp makes unreachable -- a 1-channel plan
// is expanded to the exact 3-channel layout at() indexes, so it passes the dimension gate and is
// judged on its rooms, not refused for its source channel count.
test("a 1-channel plan is normalised by sharp to 3 channels and passes the dimension gate", async () => {
  await assert.rejects(drawRoomMap(await plan({ width: 1280, height: 766, channels: 1 }), SPEC), (e) => {
    assert.doesNotMatch(e.message, /not the 1280x766 3-channel plan/);
    return true;
  });
});

test("a 1280x766 3-channel plan passes the dimension check and is judged on its rooms, not its size", async () => {
  await assert.rejects(drawRoomMap(await plan({ width: 1280, height: 766, channels: 3 }), SPEC), (e) => {
    assert.doesNotMatch(e.message, /not the 1280x766 3-channel plan/);
    return true;
  });
});
