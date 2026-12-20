import test from "node:test";
import assert from "node:assert/strict";
import {nativeVoice} from "../dist/nativeVoice.js";

test("installed translation worker handles both languages without capture", {
  skip: process.env.NEURA_TRANSLATION_TEST!=="1"
},async()=>{
  const worker=nativeVoice(false);
  try {
    await worker.prepareTranslation();
    const [target,korean]=await worker.translate("Where is the train station?");
    assert.equal(target,"ko");
    assert.match(korean,/기차역/);
    const [reverse,english]=await worker.translate(korean);
    assert.equal(reverse,"en");
    assert.match(english,/train station/i);
    assert.deepEqual(await worker.translate("감사합니다."),["en","Thank you."]);

  } finally {worker.close()}
});
