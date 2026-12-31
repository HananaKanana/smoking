/** 所有影响手感的数值集中在这里。长度：烟用 mm，其余用 cm（1 场景单位 = 1 cm）。 */
export const T = {
  // —— 烟 ——
  filterMm: 27,
  tobaccoMm: 57,
  /** 离滤嘴还剩这么多时自己熄灭 */
  deadMm: 3,
  radiusCm: 0.39,
  /** 搁着自然燃烧的速度。54mm / 0.09 ≈ 10 分钟 */
  smoulderMmPerS: 0.09,
  /** 用力吸时额外的燃烧速度 */
  drawMmPerS: 1.6,
  /** 按住后多久吸到最大力度 */
  drawRampS: 0.45,

  // —— 点火 ——
  /** 在火上烧多久才完全点着；叼着时边吸边点，快这么多倍 */
  igniteS: 2.4,
  igniteLipsBoost: 1.4,
  /** 提前拿开：烧到这个程度（1 = 点着）以上，火星多半自己燃开，以下慢慢熄灭。每次上下浮动一点 */
  igniteTip: 0.6,
  igniteTipJitter: 0.12,
  /** 火苗或光标离烟头这么近，打火机就自动吸附过去 */
  igniteSnapCm: 5.5,
  /** 吸附后要拉开这么远才松开 */
  igniteUnsnapCm: 8.5,
  /** 反过来拿烟去凑打火机，这么近就自动打火 */
  igniteCigaretteCm: 3.5,
  /** 打着后手抖出这么远才算拿开 */
  igniteCigaretteLeaveCm: 5,

  /** 拿着打火机快速来回一甩：合上，再甩打开。速度 cm/秒 */
  lighterFlickSpeed: 45,
  lighterFlickWindowS: 0.3,
  /** 花式转一圈用多久 */
  lighterSpinS: 0.42,

  // —— 按住与拖动 ——
  /** 移动超过这么多像素算拖动 */
  dragPx: 6,
  /** 按住烟不动这么久，开始吸或呼（吸只能在嘴边） */
  holdS: 0.18,
  /** 呼气时手抖不算拖动，超过这么多像素才算 */
  exhaleDragPx: 40,

  // —— 呼吸 ——
  /** 吸满一口需要的时间 */
  inhaleFullS: 3,
  /** 屏息多久后自己呼出来 */
  holdMaxS: 3,
  /** 一口满的烟用多久呼完 */
  exhaleFullS: 3.6,

  // —— 烟灰 ——
  /** 搁着时超过这个长度会自己断 */
  ashMaxMm: 24,
  /** 拿在手里、含着时能撑到这么长；从 ashDroopMm 起慢慢往下弯，提醒该弹了 */
  ashHeldMaxMm: 34,
  ashDroopMm: 10,
  /** 弯得最厉害时的弧度：末端下垂 = 这个数 × 长度(cm)² */
  ashDroop: 0.09,
  /** 比这长的灰整截掉下去再碎，短的直接是碎渣 */
  ashChunkMm: 4,
  /** 整截灰下落的加速度（cm/秒²）。比真的慢，看得清 */
  ashFallSpeedup: 200,
  /** 用力吸时，烟头每秒蹦几粒火星 */
  drawSparks: 1.2,
  /** 点着的烟直接放在桌面上，把屏幕烧焦 */
  scorch: {
    /** 焦痕最大半径（cm）和长到大半的时间 */
    radiusCm: 2.4,
    growS: 16,
    /** 火头往后退了这么远，就另起一块，连成一道 */
    stepCm: 0.5,
    /** 烟拿走后多久开始自己长好，用多久长完 */
    healAfterS: 45,
    healS: 14,
    /** 手在上面来回擦这么长的距离就干净了 */
    wipeCm: 24
  },
  /** 熏黄 */
  stain: {
    /** 抽一支黄多少（1 = 最黄） */
    perCigarette: 0.04,
    /** 一天自己褪掉多少。每天少于 6 支左右就会越来越干净 */
    fadePerDay: 0.25
  },
  /** 收拾桌面上的灰（cm） */
  sweep: {
    /** 光标离灰这么近就能扫 */
    grabCm: 0.8,
    /** 手掌多宽，扫过时带走这么近的灰 */
    radiusCm: 1.8,
    /** 点一下吹散多大一片 */
    blowCm: 4.5,
    /** 对着麦克风吹：超过这个力度灰开始飞，全力吹时每粒灰每秒飞走的机会 */
    micStrength: 0.35,
    micRate: 7
  },
  /** 甩动判定：速度（cm/秒）与时间窗内的折返次数 */
  flickSpeed: 38,
  flickWindowS: 0.45,
  flickReversals: 2,
  /** 在烟灰缸上方不用甩那么狠：轻轻一抖就掉 */
  trayFlickSpeed: 12,
  trayFlickReversals: 1,

  /** 没点的烟甩这么多个来回就折断 */
  snapReversals: 4,

  // —— 嘴边（屏幕中下） ——
  mouth: {
    /** 嘴在屏幕多高的位置：0 最上，0.5 正中，1 最下 */
    y: 0.7,
    /** 拖着烟进入这个范围就叼上，超出 leave 才算拿开（占屏幕短边的比例） */
    enter: 0.17,
    leave: 0.25,
    /** 烟凑到眼前放大多少 */
    zoom: 3,
    /** 眼睛离烟多远（放大后的 cm）。越小透视越夸张 */
    eyeCm: 39,
    /** 烟头翘起的角度：0 正对前方，90 完全竖直 */
    tiltDeg: 40,
    /** 抬手、放下的快慢，越大越快 */
    moveRate: 7,
    /** 点一下烟，自动吸这么久 */
    puffS: 2.2,
    /** 吸完憋多久再呼 */
    pauseS: 1.2,
    /** 吸完烟拿开多远（cm）：向右、向下 */
    asideCm: [7, 3]
  },

  // —— 烟圈 ——
  ring: {
    /** 吐一个用掉多少烟（满口为 1） */
    smoke: 0.18,
    /** 含着烟时按下多久以内算点一下，再久就是呼气 */
    clickS: 0.35,
    /** 点烟抽一口后，在原地多大范围内再点都算吐烟圈（cm） */
    spotCm: 3,
    speed: 17,
    lifeS: 2.6,
    /** 追前一个烟圈的速度；前一个胀到这么大（cm）才穿得过去 */
    chaseSpeed: 27,
    passRadius: 2.6
  },

  // —— 烟灰缸上方 ——
  tray: {
    /** 光标离缸中心多近进入、多远才离开（cm）。两个数拉开，边界上就不会来回跳 */
    restEnter: 7,
    restLeave: 9,
    bowlEnter: 3.4,
    bowlLeave: 5.4,
    /** 插到底后烟固定在原地，光标要拉开这么远才拔出来 */
    pullOut: 9,
    /** 换缺口要多偏这么多（弧度）才换 */
    notchStickiness: 0.5,
    /** 换姿势时用多久从慢到跟手 */
    easeS: 0.5,
    /** 烟靠近缸时，从这么远（restLeave）到这么近（cm）渐渐转成搁上去的样子 */
    alignCm: 5,
    /** 攒到这么多烟头就满了，倒掉才能再拿烟 */
    fullButts: 12,
    /** 拎着缸来回甩：速度（cm/秒）、时间窗内折返几次就倒干净 */
    shakeSpeed: 28,
    shakeWindowS: 1,
    shakeReversals: 4
  },

  // —— 掐灭 ——
  /** 拿着烟在缸里停这么久，开始慢慢往下插 */
  stubDwellS: 0.35,
  /** 从开始往下到插到底要多久；中途手一动就抬回来 */
  stubLowerS: 0.8,
  /** 手动得比这快（cm/秒）就不算停住，是在弹灰 */
  stubStillSpeed: 9,
  /** 摁下去后转多少圈熄灭；来回碾一下算半圈 */
  stubTurns: 0.8,
  /** 转到这个程度（1 = 熄灭）就松手，也算掐灭 */
  stubReleaseAt: 0.35,
  /** 只摁着不转，要闷这么久才灭 */
  stubHoldS: 5,
  /** 掐灭后至少还剩这么长烟丝才能再点 */
  relightMinMm: 7,
  /** 掐灭后余烟冒多久，越来越细 */
  stubWispS: 5,

  // —— 烟雾 ——
  smoke: {
    /** 看起来多浓：只管画面，不影响烟怎么飘。青烟、呼出的烟各一个，再加最浓时的不透明度 */
    wispThickness: 1.9,
    exhaleThickness: 2.2,
    maxOpacity: 0.88,
    /** 越大，薄的地方越通透，只有烟芯浓；为 0 时整片一起变浓，会糊成一块 */
    thinness: 0.35,
    /** 厚烟背光一侧暗多少 */
    shade: 0.3,
    velocityRes: 256,
    dyeRes: 1080,
    pressureIterations: 22,
    /** 越大散得越快（每秒） */
    dissipation: 0.42,
    velocityDamping: 0.45,
    buoyancy: 0.4,
    vorticity: 4,
    /** 烟头青烟：浓度/秒、上升速度 cm/秒、粗细 cm */
    wispRate: 14,
    wispSpeed: 11,
    wispRadius: 0.16,
    /** 呼出的烟 */
    exhaleRate: 5,
    exhaleSpeed: 42,
    exhaleRadius: 1.7,
    /** 一小口和满满一口：吐出来的速度、浓度、粗细各乘多少 */
    exhaleSpeedBy: [0.5, 1.4],
    exhaleRateBy: [0.65, 1.3],
    exhaleRadiusBy: [0.7, 1.2]
  }
} as const
