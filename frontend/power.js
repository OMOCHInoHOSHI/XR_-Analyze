// 人と動物の「戦闘力」を決める純粋ロジック。測定モードの統合 (#16) と表示 (#19) から使う。
// ブラウザではグローバル PowerLevel、Node では require した結果が同じオブジェクトになる。
// 値の決め方と階層の帯は docs/adr/0041-power-level-scouter-mode.md を参照。
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.PowerLevel = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // 人を表すラベル。YOLOE-pf の語彙のうち7語で、どれも測定対象にする。
  const HUMAN_LABELS = new Set(["person", "man", "woman", "child", "boy", "girl", "baby"]);

  // 動物の基礎値 (英語ラベル -> 数値)。この表が測定対象の一覧も兼ねる。
  // mouse は室内でパソコンのマウスと区別できないため載せない。
  // 値は見た目の大きさではなく、遊んで面白い大小関係を優先して手で決めた。
  // 並びは基礎値の昇順。同じ値の動物が少しあるのは、強さの目安を合わせたため。
  const ANIMAL_POWER = Object.freeze({
    // 虫・小魚・小鳥 (1〜10)
    cockroach: 1,
    ladybug: 1,
    butterfly: 2,
    hamster: 2,
    shrimp: 2,
    goldfish: 3,
    seahorse: 3,
    hummingbird: 4,
    duckling: 5,
    starfish: 5,
    dragonfly: 6,
    bat: 7,
    frog: 8,
    squirrel: 8,
    dove: 9,
    spider: 9,
    kitten: 10,

    // 小動物・家禽 (11〜40)
    crawfish: 11,
    chicken: 12,
    rat: 12,
    fish: 13,
    pigeon: 14,
    cat: 15,
    rabbit: 16,
    duck: 18,
    gull: 22,
    dog: 25,
    parrot: 26,
    crow: 27,
    bird: 30,
    blowfish: 32,
    koala: 33,
    crab: 35,
    penguin: 37,
    lizard: 40,

    // 中型の鳥獣・魚 (41〜180)
    ferret: 45,
    flamingo: 48,
    salmon: 50,
    sheep: 52,
    turkey: 54,
    dalmatian: 55,
    hornet: 58,
    heron: 60,
    turtle: 62,
    goat: 65,
    goose: 68,
    owl: 70,
    eel: 75,
    pig: 85,
    bulldog: 90,
    donkey: 95,
    falcon: 110,
    foal: 115,
    calf: 120,
    gazelle: 125,
    monkey: 130,
    hog: 140,
    squid: 145,
    deer: 150,
    octopus: 160,
    pony: 170,
    horse: 180,

    // 大型・猛獣 (181〜1500)
    cow: 210,
    baboon: 230,
    eagle: 260,
    camel: 280,
    elk: 300,
    panda: 320,
    snake: 350,
    zebra: 360,
    dolphin: 420,
    wolf: 480,
    giraffe: 520,
    catamount: 700,
    cougar: 750,
    bear: 800,
    alligator: 850,
    shark: 900,
    gorilla: 1000,
    grizzly: 1100,
    lion: 1200,
    hippopotamus: 1300,
    tiger: 1400,
    elephant: 1500,
  });

  // 階層の表示名。添字が tierOfPower の戻り値と対応する (3 は振り切れ)。
  const TIER_NAMES = Object.freeze(["一般人", "手練れ", "達人", "計測不能"]);

  // 人をラベルだけで体格の分類に分ける。小柄・筋肉質・巨漢は画像での判定 (#24) に
  // 任せ、ここでは赤子・子ども・標準だけを返す。
  const HUMAN_CLASS_BY_LABEL = Object.freeze({
    baby: "baby",
    child: "child",
    boy: "child",
    girl: "child",
    person: "normal",
    man: "normal",
    woman: "normal",
  });

  // 階層の境目。人は 5〜500 が一般人、500〜1万が手練れ、1万〜100万が達人。
  const TIER_TRAINED = 500;
  const TIER_MASTER = 10000;

  // 動物の値の揺らぎ。枠の面積の平方根を代表寸法とみなし、0.5 (画面の半分) で
  // 上限に達する 0.9〜1.1 の係数を掛ける。枠の大きさはカメラからの距離でも
  // 変わるため、本物の体格差ではなく「同じ動物でも多少違う」程度にとどめる。
  const WOBBLE_MIN = 0.9;
  const WOBBLE_WIDTH = 0.2;
  const WOBBLE_FULL_SIZE = 0.5;

  function isMeasurable(label) {
    return HUMAN_LABELS.has(label) || Object.prototype.hasOwnProperty.call(ANIMAL_POWER, label);
  }

  function humanClassOf(label) {
    if (!Object.prototype.hasOwnProperty.call(HUMAN_CLASS_BY_LABEL, label)) return null;
    return HUMAN_CLASS_BY_LABEL[label];
  }

  function tierOfPower(value) {
    if (value >= TIER_MASTER) return 2;
    if (value >= TIER_TRAINED) return 1;
    return 0;
  }

  function drawAnimalPower(label, box) {
    // 表に無いラベル (mouse や物体) は測定対象外。
    if (!Object.prototype.hasOwnProperty.call(ANIMAL_POWER, label)) return null;
    // 枠が欠けていても落ちないように 0 として扱う (揺らぎの下限 0.9 になる)。
    const w = box ? box.w : 0;
    const h = box ? box.h : 0;
    const size = Math.sqrt(Math.max(0, w) * Math.max(0, h));
    const factor = WOBBLE_MIN + WOBBLE_WIDTH * Math.min(1, size / WOBBLE_FULL_SIZE);
    const power = Math.max(1, Math.round(ANIMAL_POWER[label] * factor));
    return { power, tier: tierOfPower(power) };
  }

  return {
    HUMAN_LABELS,
    ANIMAL_POWER,
    TIER_NAMES,
    isMeasurable,
    humanClassOf,
    tierOfPower,
    drawAnimalPower,
  };
});
