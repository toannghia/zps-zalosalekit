import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zaloEmoji } from "../src/zalo/emoticons.ts";

describe("Biểu tượng Zalo dạng mã chữ → emoji", () => {
  it("đổi mã đứng riêng, không phân biệt hoa thường", () => {
    assert.equal(zaloEmoji("/-strong"), "👍");
    assert.equal(zaloEmoji(":d"), "😃");
    assert.equal(zaloEmoji(":D"), "😃");
    assert.equal(zaloEmoji("/-HEART"), "❤️");
    assert.equal(zaloEmoji("Ok /-strong /-heart"), "Ok 👍 ❤️");
    assert.equal(zaloEmoji("Cảm ơn :) nhé :))"), "Cảm ơn 🙂 nhé 😆");
    assert.equal(zaloEmoji("hẹn mai :)."), "hẹn mai 🙂.");
    assert.equal(zaloEmoji("_()_"), "🙏");
  });
  it("không đụng vào chữ thường, giờ, đường link", () => {
    assert.equal(zaloEmoji("giá 10:30 (sáng)"), "giá 10:30 (sáng)");
    assert.equal(zaloEmoji("http://shop.vn/-strong"), "http://shop.vn/-strong");
    assert.equal(zaloEmoji("a:)"), "a:)");
    assert.equal(zaloEmoji("/-strongest"), "/-strongest");
    assert.equal(zaloEmoji(null), null);
    assert.equal(zaloEmoji(""), "");
  });
});
