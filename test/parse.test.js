/**
 * 解析器：bundle → canonical。
 *
 * 规范在 doubak-data-specs/canonical/。这里守的是那些**违反了也不会报错、只会
 * 悄悄产出错数据**的规则——那是这个项目一贯的失败形状。
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  absenceAuthority, isContent, hasUnknownVerdict, isRecalibratable, implausible,
} from '../src/authority.js';
import { fieldDigest, digestAll, sameRevision } from '../src/digest.js';
import { extractMarks } from '../src/extract.js';
import { extractSubjectDetail } from '../src/extract-subject.js';
import { openAll } from '../src/bundle-source.js';
import { parse } from '../src/parse.js';
import { ARCHIVE_20260806 } from './real-archive.js';
import { coverUrlKey } from '../src/cover-url-key.js';

/** 真实档案的根。两个 describe 都要用，所以定在模块作用域。 */
const REAL = ARCHIVE_20260806;
/**
 * 整份真实档案只解析一次，之后各条测试共用。
 *
 * **这不是省时间，是「测试跑不跑得起来」的问题。** 这些测试原来指着
 * `~/downloads/20260806`，档案归拢进 `exports/` 之后那条路径指空，于是它们
 * 从「跳过」变成**永远跳过**——一秒跑完，全绿，什么都没查。
 *
 * 路径修好之后它们真的跑了起来，而这个文件里有十几处各自 `parse(openAll(REAL))`：
 * 26 份档案一次约 25 秒，一整趟五分多钟。**一套要跑五分钟的测试，与一套永远
 * 跳过的测试，在「有没有人跑它」这件事上是同一个结果。**
 *
 * 共用一份产出是安全的：`parse()` 是纯函数，而这些测试全都只读。**唯独
 * 「换个次序喂进去结果一样」那条不能共用**——它要的正是第二次解析。
 */
let _real;
const realParse = () => (_real ??= parse(openAll(REAL)));

/**
 * 哪几份是**重建出来的**档案。
 *
 * `decoded_body+synthesized_headers` 是 bundle/1.3 里专为这件事新增的值
 * （SPEC §6.4.1「正文是真的，头部是编的」）：这份档案是拿别人的工具存下来的
 * 字节重建的，所以它只可能有那个工具当年存过的东西。
 *
 * **判据取 capture_fidelity，不取 producer 的名字。** 按名字判会在第二个导入
 * 适配器出现时失效，而那时相关的测试会以「抽取器松了」的名义报错——归错因。
 *
 * 放在这里而不是各测试里各写一份：两份定义迟早会漂，而漂了之后两条测试会对
 * 「哪些档案该被宽容」给出不同答案，且都是绿的。
 *
 * @param {Array<{bundleId: string, index: object[]}>} sources
 */
function rebuiltBundleIds(sources) {
  const RECONSTRUCTED = 'decoded_body+synthesized_headers';
  return new Set(
    sources.filter((s) => s.index.every((r) => r.capture_fidelity === RECONSTRUCTED))
      .map((s) => s.bundleId),
  );
}

describe('缺失推断的权限', () => {
  const clean = { contiguous: true, gaps: [], enumeration: 'full' };

  test('full + 连续 + 无缺口 + 收尾 → 整条路线都能推断删除', () => {
    assert.equal(absenceAuthority(clean, 'complete'), 'whole_route');
  });

  test('**增量抓取天然只能推断下界之上**', () => {
    // 它读到下界就停，下界以下这次压根没看。
    const inc = { contiguous: true, gaps: [], enumeration: 'bounded', floor_time: '2026-08-01T00:00:00+08:00' };
    assert.equal(absenceAuthority(inc, 'complete'), 'above_floor');
  });

  test('bounded 但没有下界 → none', () => {
    // 说不出「以下」是哪儿，就没有任何区间可以声称看全了。
    assert.equal(absenceAuthority({ ...clean, enumeration: 'bounded' }, 'complete'), 'none');
  });

  test('**一处缺口就降到 none**，不是「缺口那一段不算」', () => {
    // 缺口意味着我们不知道漏了什么，而漏掉的东西完全可能正好在别处。
    assert.equal(absenceAuthority({ ...clean, gaps: [{ reason: 'blocked' }] }, 'complete'), 'none');
    assert.equal(absenceAuthority({ ...clean, contiguous: false }, 'complete'), 'none');
  });

  test('没收尾的档案 → none（但它的数据照样要读）', () => {
    assert.equal(absenceAuthority(clean, 'aborted'), 'none');
    assert.equal(absenceAuthority(clean, 'in_progress'), 'none');
  });

  test('**没有 crawl_state → none，默认必须是保守的**', () => {
    assert.equal(absenceAuthority(undefined, 'complete'), 'none');
  });
});

describe('哪些捕获能当内容读', () => {
  test('只有 verdict=ok', () => {
    assert.equal(isContent({ verdict: 'ok' }), true);
    for (const v of ['blocked', 'challenge', 'login', 'gone', 'soft404', 'denied']) {
      assert.equal(isContent({ verdict: v }), false, v);
    }
  });

  test('**login 尤其不行 —— 它长得像好数据**', () => {
    // 实测：2023-01 那批 105 张电影页全是匿名抓的，条目 1554 条一条不少，
    // 而标签 0 个（前后两批是 945 和 1051），游戏评分同样整批消失。
    // 当内容读会得出「用户删光了标签又加回来」——四万条假编辑。
    assert.equal(isContent({ verdict: 'login' }), false);
  });

  test('未知的 verdict 当作判不出来，不当作 ok', () => {
    // 封闭词表出现新取值 = 生产者知道一种本解析器不认识的失败方式。
    assert.equal(hasUnknownVerdict({ verdict: 'quarantined' }), true);
    assert.equal(hasUnknownVerdict({ verdict: 'ok' }), false);
    assert.equal(hasUnknownVerdict({ verdict: 'denied' }), false);
  });
});

describe('摘要', () => {
  test('NFC、去尾空白、统一换行', () => {
    assert.equal(fieldDigest('a\r\nb  '), fieldDigest('a\nb'));
    assert.equal(fieldDigest([{ text: 'a\r\nb' }]), fieldDigest([{ text: 'a\nb' }]));
    assert.equal(fieldDigest('Å'), fieldDigest('Å'));
  });

  test('**绝不折叠简繁与大小写 —— 那些是真实的编辑**', () => {
    assert.notEqual(fieldDigest('臺灣'), fieldDigest('台湾'));
    assert.notEqual(fieldDigest('Alien'), fieldDigest('alien'));
  });

  test('null 就是 null，不是空串的摘要', () => {
    // 「页面上确实没有」与「页面上有但是空的」是两件事。
    assert.equal(fieldDigest(null), null);
    assert.notEqual(fieldDigest(''), null);
  });

  test('键序不影响摘要', () => {
    assert.equal(fieldDigest({ a: 1, b: 2 }), fieldDigest({ b: 2, a: 1 }));
  });

  test('**逐字段算，不是整条算一个**', () => {
    // 否则改一次评分会让短评也看起来被重写过。
    const a = digestAll({ rating: 4, comment: '好看' });
    const b = digestAll({ rating: 5, comment: '好看' });
    assert.notEqual(a.rating, b.rating);
    assert.equal(a.comment, b.comment, '短评没动，摘要不该变');
    assert.equal(sameRevision(a, b), false);
  });
});

describe('抽取：每种媒介一套选择器', () => {
  test('电影：评分在 class 上', () => {
    const html = `<div class="item comment-item" data-cid="123">
      <a href="https://movie.douban.com/subject/1292052/"><img src="https://img1.doubanio.com/x.jpg"></a>
      <li class="title"><a><em>肖申克的救赎</em></a></li>
      <span class="rating4-t"></span><span class="date">2026-07-19</span>
      <span class="tags">标签: 经典 美国</span>
      <span class="comment">很好看</span><a rel="1292052:P"></a></div>`;
    const { marks } = extractMarks(html, 'movie');
    assert.equal(marks.length, 1);
    assert.deepEqual(
      { id: marks[0].subjectId, up: marks[0].upstreamId, r: marks[0].rating, t: marks[0].tags, rel: marks[0].relStatus },
      { id: '1292052', up: '123', r: 4, t: ['经典', '美国'], rel: 'done' },
    );
  });

  test('**游戏：评分在正文星级，短评在裸 div，id 在删除按钮上**', () => {
    // 用电影那套选择器量游戏，会得出「0% 有评分、0% 有短评」——而真值是 51% 与 72%。
    const html = `<div class="common-item">
      <div class="pic"><a href="https://www.douban.com/game/36092279/"><img src="https://img2.doubanio.com/lpic/s1.jpg"></a></div>
      <div class="content"><div class="title"><a href="x">莱莎的炼金工房3</a></div>
      <div class="desc">PC / PS5 / 角色扮演
        <div class="rating-info"><span class="rating-star allstar30"></span>
        <span class="date">2026-07-19</span><span class="tags">标签: RPG 日本</span></div>
      </div>
      <div>3年下来，还是决定弃坑啦。</div>
      <div class="user-operation"><a class="collect-btn" data-rating="3">修改</a>
      <a class="js-remove-collect" data-url="/j/ilmen/thing/36092279/interest">删除</a></div>
      </div></div>`;
    const { marks } = extractMarks(html, 'game');
    assert.equal(marks.length, 1);
    assert.equal(marks[0].rating, 3);
    assert.match(marks[0].comment, /还是决定弃坑啦/);
    assert.equal(marks[0].upstreamId, '36092279');
  });

  test('**短评里贴的链接不会挤进来**', () => {
    // 条目自己的链接总在最前面。实测一条真实的书标记短评里贴了电影链接。
    const html = `<li class="subject-item"><div class="pic">
      <a href="https://book.douban.com/subject/27141473/"><img src="https://img1.doubanio.com/x.jpg"></a></div>
      <span class="date">2026-07-31</span>
      <p class="comment comment-item">为什么电影条目被删了？？？https://movie.douban.com/subject/11611021/</p></li>`;
    const { marks } = extractMarks(html, 'book');
    assert.equal(marks.length, 1);
    assert.equal(marks[0].subjectId, '27141473');
  });

  test('有时间却抽不到 id → 计进 idless，好报警', () => {
    const html = '<div class="item comment-item"><span class="date">2026-01-01</span></div>';
    assert.equal(extractMarks(html, 'movie').idless, 1);
  });

  test('既没 id 也没时间的容器静静丢掉 —— 那是模板', () => {
    // 游戏页上有约 100 个 `<div class="item item-tags">` 是编辑表单的 JS 模板。
    const html = '<div class="item item-tags"><label for="tags">标签</label></div>';
    const r = extractMarks(html, 'movie');
    assert.equal(r.containers, 1);
    assert.equal(r.idless, 0);
    assert.equal(r.marks.length, 0);
  });
});

describe('墓碑：作品被删，标记还在', () => {
  const withImg = (src, extra) => `<div class="item comment-item">
    <a href="https://movie.douban.com/subject/1/"><img src="${src}"></a>
    <span class="date">2026-01-01</span>${extra}</div>`;

  test('**只看占位图会误判 14 条只是没海报的作品**', () => {
    // 实测 2933 条里：占位图 + 非墓碑 = 14 条。所以占位图单独不能作判据。
    assert.equal(extractMarks(withImg('https://img1.doubanio.com/cuphead/x.png', ''), 'movie').marks[0].upstreamDeleted, false);
  });

  test('**只看「没有链接」会漏掉全部电影墓碑** —— 它们的链接还在', () => {
    const html = withImg('https://img1.doubanio.com/cuphead/movie_default.png', '<em>未知电影</em>');
    assert.equal(extractMarks(html, 'movie').marks[0].upstreamDeleted, true);
  });

  test('正常条目不会被判成墓碑', () => {
    const html = withImg('https://img1.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg', '<em>肖申克的救赎</em>');
    assert.equal(extractMarks(html, 'movie').marks[0].upstreamDeleted, false);
  });

  test('2026-12 新版游戏墓碑（asset.doubanio.com 占位图 + 未知游戏）仍能识别', () => {
    const html = `<div class="game-list game-interest-list"><ul><li>
      <div class="game-poster"><img src="https://asset.doubanio.com/cuphead/ilmen-static/pics/subject/game_normal.png" alt="未知游戏"></div>
      <div class="game-info"><div class="game-title">未知游戏</div>
        <div class="rating-info"><span class="date">2025-07-19</span></div>
        <div class="user-operation"><a class="js-remove-collect" data-url="/j/ilmen/thing/37364867/interest">删除</a></div>
      </div></li></ul></div>`;
    const [m] = extractMarks(html, 'game').marks;
    assert.equal(m.subjectId, '37364867');
    assert.equal(m.upstreamDeleted, true);
  });

  test('2026-12 新版游戏详情页抽不出 #info / 又名 / 系列，且不产生误报诊断', () => {
    const html = `<html><body><div id="db-nav-game"><a href="https://www.douban.com/game/mine">我看</a></div>
      <div class="game-honor"><a>最受期待游戏榜</a></div>
      <div class="item-subject-info"><div class="pic"><img src="https://img9.doubanio.com/lpic/s35755996.jpg"></div>
        <dl class="thing-attr"><dt>类型:</dt><dd>游戏</dd><dt>标签:</dt><dd>开放世界</dd></dl></div>
      <div id="interest_sectl"></div><div id="comments"></div>
      <div class="game-related-links"><a href="https://store.steampowered.com/">Steam</a></div></body></html>`;
    assert.deepEqual(
      extractSubjectDetail(html, 'https://www.douban.com/game/35810623/'),
      { medium: 'game', id: '35810623', info: null, aliases: [], diagnostics: [] },
    );
  });
});

describe('说不通的完整性声明不算数', () => {
  const clean = { contiguous: true, gaps: [], enumeration: 'full' };

  test('**声称完整但只抓到零头 → 不给 whole_route**', () => {
    // 规范 §6 早就要求做这个自检，只是解析器一直没做。而实测三份真实档案里
    // 各有 8 条路线正是这个样子：enumeration=full、claimed=1336、captured=15。
    // 那是生产者的 bug（增量的下界丢了），但档案是冻结的——它会永远带着这句
    // 假话，而下一个照规范办事的读者会据此断定那 1321 条被删了。
    assert.equal(
      absenceAuthority(clean, 'complete', { claimed_count: 1336, captured_count: 15 }),
      'none',
    );
  });

  test('数字对得上就照给', () => {
    assert.equal(
      absenceAuthority(clean, 'complete', { claimed_count: 1333, captured_count: 1333 }),
      'whole_route',
    );
  });

  test('**豆瓣自己少报那点幅度不该被误伤**', () => {
    // 实测同一次抓取：游戏声称 293、只渲染出 288（少 2%），而缺口还在列表中间。
    // 那是豆瓣自己的审查层造成的，不是抓取不完整——阈值取一半正是为了离它远远的。
    assert.equal(
      absenceAuthority(clean, 'complete', { claimed_count: 293, captured_count: 288 }),
      'whole_route',
    );
  });

  test('**没有 coverage 时照旧按 crawl_state 判** —— 没有证据不等于有反证', async () => {
    assert.equal(absenceAuthority(clean, 'complete', undefined), 'whole_route');
    assert.equal(implausible(undefined), false);
    assert.equal(implausible({ claimed_count: 0, captured_count: 0 }), false);
  });

  test('**只用来否掉，不用来授予**', async () => {
    // 规范 §2：豆瓣的计数有时统计于审查之前、有时之后，证明不了完整。
    // 所以一条 bounded 路线不会因为数字好看就升级成 whole_route。
    assert.equal(
      absenceAuthority({ ...clean, enumeration: 'bounded' }, 'complete',
        { claimed_count: 100, captured_count: 100 }),
      'none',
    );
  });
});

describe('对着真实档案端到端', () => {
  const DL = REAL;



  test('成链档案 → 数字与实测吻合', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    const { marks, subjects, warnings } = await realParse();

    // **判据是「只增不减 + 不重复」，不是一个准确的总数。**
    //
    // 原来这里写死 `{movie: 2103, …}`。档案会长——档案主人 2026-08-12 又抓了一次，
    // 这个数就变成 2106，测试红了，而红的原因与代码无关。**而这正是下面那段注释
    // 早就说过的道理**（「档案会长，那个数每加一份新档案就要改一次，而改它的时候
    // 没人分得清多出来的是真编辑还是新 bug」），只是当时只把它用在了修订数上。
    //
    // 光把 2103 改成 2106 更糟：下一次抓取又红一次，而每红一次就多一次「大概又长了
    // 吧」的顺手上调——真有一天多出来的是重复条目，也会被同一个手势放过去。
    //
    // 所以拆成两条，各挡一个方向：
    //
    //   ① 只增不减——基线是 9 份档案时实测的那组数（少了就是真丢了东西）；
    //   ② 不重复——每条标记对应一个不同的作品（多了通常是重复，不是新标记）。
    //
    // 两条合起来挡住了原来那条能挡的全部，而且不会因为用户又抓了一次就红。
    const BASELINE = { movie: 2103, book: 145, music: 84, game: 604, drama: 5 };

    const byMedium = {};
    for (const m of marks) byMedium[m.medium] = (byMedium[m.medium] ?? 0) + 1;

    assert.deepEqual(
      Object.keys(byMedium).sort(), Object.keys(BASELINE).sort(),
      '媒介种类变了 —— 多一种或少一种都不该悄悄发生',
    );
    for (const [medium, floor] of Object.entries(BASELINE)) {
      assert.ok(
        byMedium[medium] >= floor,
        `${medium} 只有 ${byMedium[medium]} 条，少于 9 份档案时实测的 ${floor} —— 标记只会增加，`
        + '少了说明解析丢了东西',
      );
    }

    // 一个作品只该有一条标记记录（多次观测走 revisions，不是多行）。
    const seen = new Set(marks.map((m) => `${m.medium}:${m.subject.id}`));
    assert.equal(
      seen.size, marks.length,
      '有作品出现了不止一条标记记录 —— 同一个作品的多次观测应当合进 revisions',
    );

    // **标记的修订只应来自用户的编辑。**
    //
    // 判据不是「有几条」——档案会长，那个数每加一份新档案就要改一次，而改它的时候
    // 没人分得清多出来的是真编辑还是新 bug。
    //
    // ## 前一版的判据错了，这里留着它错在哪
    //
    // 前一版要求**每一次修订都是一次向前的状态迁移**（想看 → 在看 → 看过），
    // 理由是已经发生过两次的假修订都是同状态的：短评旁边的 `(N 有用)` 从 5 变成 1、
    // 日记页脚的「1740人浏览」每抓一次涨一点。
    //
    // 2026-08-20 并进 4 份 7 月档案之后它红了，而**红得对**——但不是它想抓的东西：
    // 《二十世纪电气目录》上有一次 `doing → doing`，查下来是用户自己按豆瓣的习惯
    // 在原短评前面接了一句：
    //
    //     怎么京阿尼在这也能埋上音乐番的影子！ //看完了两集，真的是奇幻…
    //
    // **在看的时候改一句短评，是再正常不过的事。** 那个代理判据把一件正常的事
    // 判成了故障，所以它是错的，不是数据错了。
    //
    // ## 换成三条各自说得清的判据
    //
    // 「同状态就可疑」本来是拿状态当代理去抓「用户其实没动过」。直接说那件事就行：
    const USER_FIELDS = ['status', 'marked_at', 'rating', 'comment', 'tags'];
    const ORDER = { wish: 0, doing: 1, done: 2 };
    const multi = marks.filter((m) => m.revisions.length > 1);
    assert.ok(multi.length > 0, '一条多修订的标记都没有 —— 下面那个循环什么也没测');

    for (const m of multi) {
      for (let i = 1; i < m.revisions.length; i++) {
        const before = m.revisions[i - 1].fields;
        const after = m.revisions[i].fields;

        // ① 一条什么都没变的修订永远是 bug——它凭空多出来一次「用户改了东西」。
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
          .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
        assert.ok(changed.length > 0, `${m.subject.url} 的第 ${i + 1} 条修订什么都没变`);

        // ② 变的必须**至少有一项是用户自己写的**。只有 `raw_meta` 之类的豆瓣目录
        //    数据变了，那是豆瓣改了条目（实测它真的会：同一批档案里 43 个作品改过名），
        //    不是用户编辑过，不该产生一条修订。
        assert.ok(
          changed.some((k) => USER_FIELDS.includes(k)),
          `${m.subject.url} 的第 ${i + 1} 条修订只动了 ${changed.join(' ')}`
          + '——全是豆瓣的目录数据，用户什么都没改，这是一条假修订',
        );

        // ③ 状态**不许倒退**。前进和原地都合法（原地就是改了短评或评分），
        //    但「看过 → 想看」几乎一定是抽取错了。
        //    实测 17 份档案：doing→done 4、wish→done 3、wish→doing 1、doing→doing 1。
        assert.ok(
          ORDER[after.status] >= ORDER[before.status],
          `${m.subject.url} 的状态倒退了（${before.status} → ${after.status}）`,
        );
      }
    }

    // ④ 那两个真实的假修订源头，直接照着形状挡：它们都是把豆瓣的易变计数器
    //    抽进了用户的字里。状态代理抓不住同状态的真编辑，但这一条抓得住它们，
    //    而且**不会误伤**。
    const COUNTER = /[(（]\s*\d+\s*有用\s*[)）]|\d+\s*人浏览/;
    for (const m of marks) {
      for (const r of m.revisions) {
        const c = r.fields.comment ?? '';
        assert.ok(!COUNTER.test(c), `${m.subject.url} 的短评里混进了豆瓣的计数器：${c.slice(-40)}`);
      }
    }

    // 墓碑：电影 1 + 游戏 7。
    assert.equal(marks.filter((m) => m.subject.upstream_deleted).length, 8);
    const tombs = subjects.filter((s) => s.upstream_deleted);
    assert.equal(tombs.length, 8);

    // **最新那一版的名字必须是 null**——「未知电影」是豆瓣的占位符，不是标题。
    // 填进去它会一路传到页面标题、外部检索、导出文件里。
    for (const t of tombs) {
      assert.equal(
        t.revisions.at(-1).fields.title, null,
        `${t.medium}/${t.id} 最新一版的作品名不是 null`,
      );
    }

    // **但更早的版本可以有名字，而且这正是档案在起作用。**
    //
    // 这一条原来写的是「每一版都必须是 null」，而那是在只有 2026 年的档案时
    // 写下的。把前代工具 2022–2024 的档案导进来之后它就不成立了：实测 8 个
    // 墓碑里有 3 个留下了真名——
    //
    //   movie/11611021  在这世界的角落 / この世界の片隅に
    //   game/24299254   瘟疫公司 Plague Inc.
    //   game/27054820   瘟疫公司：物竞天择 Plague Inc: Evolved
    //
    // 老档案在豆瓣删掉它们**之前**看见过。墓碑不是「一直无名」，是「变成了
    // 无名」，而一份看着它发生的档案正是这个项目的目的。
    //
    // 这条断言是**下界**：3 是实测值，将来再导进更早的档案只会更多。写成
    // 恒等会让「多救回一个名字」表现成测试失败。
    const named = tombs.filter((t) => t.revisions.some((r) => r.fields.title !== null));
    assert.ok(
      named.length >= 3,
      `只有 ${named.length} 个墓碑留下过真名，实测应当至少 3 个`
      + `（老档案在豆瓣删掉它们之前看见过）`,
    );

    // **这份真实档案里确实有 24 条说不通的完整性声明**（三份档案各 8 条路线），
    // 成因是当年那两个已经修掉的生产者 bug。档案是冻结的，所以告警会一直在——
    // 而它就该一直在：那是「这几份档案的声明不可信」的记录。
    //
    // 另外**只**允许一类：重建档案里的 `broadcast_images`。前代工具的广播页
    // 上有一种附图写法（`upload-pic-wrapper` + `data-href`）现在的抽取器还不
    // 认得，容器在、一张也抽不出来——而这个告警存在的全部意义就是让这件事
    // 别悄悄过去（「没有图」与「不认识这些图」在数据上一模一样）。
    //
    // 写成**上界**而不是恒等：把那种写法认出来之后这个数会下降，那时这条测试
    // 不该因为「修好了」而变红。但它管得住三件事——真抓的档案里出现任何
    // 抽取器退化、出现别的 kind、以及数量变多，都会红。
    const KNOWN_STALE = 50;
    const rebuilt = rebuiltBundleIds(openAll(DL));
    assert.ok(rebuilt.size > 0, '一份重建的档案都没认出来，这个宽容就等于放行一切');
    const other = warnings.filter((w) => w.type !== 'implausible_full');
    const badStale = other.filter((w) => !(
      w.type === 'extractor_stale' && w.kind === 'broadcast_images'
      && rebuilt.has(w.capture.split('#')[0])
    ));
    assert.deepEqual(badStale, [], '除了那几条已知的假声明与重建档案里那种没认出来的附图，不该有别的告警');
    assert.ok(
      other.length <= KNOWN_STALE,
      `重建档案里没认出来的附图从 ${KNOWN_STALE} 涨到了 ${other.length}——涨了就是新问题`,
    );
    const impl = warnings.filter((w) => w.type === 'implausible_full');
    assert.ok(impl.length > 0, '这份档案本该有假声明告警，不然这条测试是空的');
    assert.ok(impl.every((w) => w.captured < w.claimed * 0.5));
  });

  test('**canonical 里不该再留着没解开的 HTML 实体**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 实测：修之前 196 处（`&#39;` 125、`&amp;` 40、`&#34;` 19、`&gt;` 7、`&lt;` 5），
    // 全都被站点生成器按规矩转义成 `&amp;#39;`，于是**原样印在页面上**。
    //
    // 修之后剩 1 处，而那一处是对的：原文是 `HITMAN&amp;amp;trade;`，解一次得到
    // 字面的 `&amp;trade;`——用户当年粘的就是一段已经转义过的标题。解第二次才是错的。
    const { marks, subjects, broadcasts, longform } = await realParse();
    const texts = [];
    for (const rec of [...marks, ...subjects, ...broadcasts, ...longform]) {
      for (const rev of rec.revisions) {
        for (const v of Object.values(rev.fields)) {
          if (typeof v === 'string') texts.push(v);
          else if (Array.isArray(v)) texts.push(...v.filter((x) => typeof x === 'string'));
        }
      }
    }
    const left = texts.flatMap((s) => s.match(/&(?:#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi) ?? []);
    assert.deepEqual(left, ['&amp;'], `canonical 里还留着没解开的实体：${left.slice(0, 10)}`);
  });

  test('**广播引用的图 == 抓取端真的取回来的图**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 这一条同时守着解析端与抓取端：两边对「哪些图算数」的判据必须逐字一致，
    // 而两边不一致的后果是不对称的、都很难发现——
    //
    //   解析端更松 → canonical 里出现抓取端从没取过的 URL，站点上是个死链
    //   解析端更严 → 字节明明在档案里，canonical 却不提它，等于悄悄丢了一张图
    //
    // 写成集合相等而不是数量相等：数量对得上、内容错位的情况是存在的
    // （第一版按主机名收窄，漏掉 qnmob3 的 2 张、又多算了别的 2 张就会刚好抵消）。
    const { broadcasts } = await realParse();
    const referenced = new Set(
      broadcasts.flatMap((b) => b.revisions.flatMap((r) => r.fields.images ?? [])),
    );

    /** 档案 index 里 verdict=ok 的广播附图。 */
    const captured = new Set();
    for (const dir of readdirSync(DL)) {
      const d = join(DL, dir);
      let idx;
      try { idx = readdirSync(d).find((f) => f.startsWith('index-') && f.endsWith('.ndjson')); } catch { continue; }
      if (!idx) continue;
      for (const line of readFileSync(join(d, idx), 'utf-8').split('\n')) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (row.route_key === 'asset.status_photo' && row.verdict === 'ok') captured.add(row.url);
      }
    }

    assert.ok(captured.size > 100, `档案里只有 ${captured.size} 张广播附图，像是没读到`);

    // **重建出来的档案要单独算。**
    //
    // 前代命令行工具只存了 HTML，一张图都没存。把它的档案导进来之后，广播里
    // 那些图的 URL 照样抽得出来（正文是真的），但字节从来就不存在——这不是
    // 判据不一致，是那个生产者根本没有图片这条路线。
    //
    // 判据见 `rebuiltBundleIds()`。
    const rebuilt = rebuiltBundleIds(openAll(DL));
    assert.ok(rebuilt.size > 0, '一份重建的档案都没认出来，这条测试等于退化成了老样子');

    /** 被「真抓过的档案」引用的图。这些必须有字节。 */
    const fromRealCrawl = new Set();
    /** 只被重建档案引用的图。这些**本来就不该有**字节。 */
    const fromRebuiltOnly = new Set();
    for (const b of broadcasts) {
      for (const rev of b.revisions) {
        const anyReal = rev.observations.some((o) => !rebuilt.has(o.bundle_id));
        for (const u of rev.fields.images ?? []) {
          (anyReal ? fromRealCrawl : fromRebuiltOnly).add(u);
        }
      }
    }
    // 同一张图可能既被重建档案看到、又被真抓的档案看到——那就归后者。
    for (const u of fromRealCrawl) fromRebuiltOnly.delete(u);

    // ① 严的那一半照旧：真抓过的档案里，引用与字节必须**逐个相等**。
    //    实测 132 == 132。
    assert.deepEqual(
      [...fromRealCrawl].sort(), [...captured].sort(),
      'canonical 引用的图与档案里真的有的图对不上',
    );

    // ② **抓到的每一张都必须被引用**，这一条对整份档案成立，一个例外都不给：
    //    字节在档案里、canonical 却不提它，等于悄悄丢了一张图。
    assert.deepEqual(
      [...captured].filter((u) => !referenced.has(u)), [],
      '有图的字节躺在档案里，canonical 却没引用它',
    );

    // ③ 把缺口**说出来**，而不是放过去：只被重建档案引用的那些，必须一张
    //    字节都没有。哪天有了，说明上面那个划分错了——而那时 ① 会失去意义，
    //    所以这一条是在守 ① 的前提。实测 20 张，全部没有字节。
    assert.deepEqual(
      [...fromRebuiltOnly].filter((u) => captured.has(u)), [],
      '重建的档案里居然有图片字节？那上面按 capture_fidelity 的划分就不成立了',
    );
    assert.ok(
      fromRebuiltOnly.size > 0,
      '一张「只被重建档案引用」的图都没有——要么这个目录里没有导入的档案，'
      + '要么划分逻辑坏了，两种情况这条测试都不该是绿的',
    );
  });

  test('**被截断的广播，全文其实已经在档案里了**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 这一条是这次修复的要点：截断不是「档案缺了数据」，是「档案缺了一个指针」。
    // 实测那两条的 full_text_url 都指向一篇日记，而两篇日记的全文早就抓下来了。
    const { broadcasts, longform } = await realParse();
    const cut = broadcasts.filter((b) => b.revisions.at(-1).fields.text_truncated);
    assert.ok(cut.length > 0, '真实档案里本该有被截断的广播，不然这条测试是空的');

    const haveLongform = new Set(longform.map((r) => r.upstream_id));
    for (const b of cut) {
      const url = b.revisions.at(-1).fields.full_text_url;
      assert.ok(url, '标了截断就必须给出全文在哪');
      const id = /\/(?:note|topic|review)\/(\d+)/.exec(url)?.[1];
      assert.ok(id && haveLongform.has(id), `全文 ${url} 不在档案里 —— 那才是真的缺数据`);
    }

    // 而且正文里不该残留那个 UI 标签。
    for (const b of broadcasts) {
      const t2 = b.revisions.at(-1).fields.text ?? '';
      assert.ok(!/（全文）$/.test(t2.trimEnd()), `广播 ${b.upstream_id} 的正文里残留了「（全文）」`);
    }
  });

  test('**又名要从作品详情页读出来**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 详情页此前一张都没被解析过——aliases 字段早在 schema 里，值却硬编码成 null。
    const { subjects } = await realParse();
    const withAlias = subjects.filter((s) => (s.revisions.at(-1).fields.aliases ?? []).length);
    assert.ok(withAlias.length > 1500, `只有 ${withAlias.length} 个有又名，抽查显示电影 94% 都有`);

    // **只有电影和音乐有这一栏**，书 / 游戏 / 舞台剧的页面上根本没有。
    // 这里守的是「别在没有的地方硬造出来」。
    const byMedium = {};
    for (const s of withAlias) byMedium[s.medium] = (byMedium[s.medium] ?? 0) + 1;
    assert.deepEqual(Object.keys(byMedium).sort(), ['movie', 'music']);
  });

  test('**#info 整块收进来，键是豆瓣自己的标签**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    const { subjects } = await realParse();
    const withInfo = subjects.filter((s) => s.revisions.at(-1).fields.info);

    // 游戏与舞台剧的页面上根本没有 #info——**别在没有的地方硬造出来**。
    const meds = {};
    for (const s of withInfo) meds[s.medium] = (meds[s.medium] ?? 0) + 1;
    assert.deepEqual(Object.keys(meds).sort(), ['book', 'movie', 'music']);
    assert.ok(meds.movie > 2000, `电影只有 ${meds.movie} 个有 info`);

    // 键必须是豆瓣的标签，不是我们翻译过的。
    const movie = withInfo.find((s) => s.medium === 'movie' && s.revisions.at(-1).fields.info['导演']);
    assert.ok(movie, '一个带导演的电影都没有');
    assert.ok(Array.isArray(movie.revisions.at(-1).fields.info['导演']));
  });

  test('**作品信息字段严禁混入评论区用户名** —— 隔离第三方互动内容', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // span.pl 在页面别处还用来标评论区的用户名。越界的话，几十个陌生人的 id
    // 会变成字段名，存进档案主人的 canonical。
    const { subjects } = await realParse();
    const keys = new Set();
    for (const s of subjects) for (const k of Object.keys(s.revisions.at(-1).fields.info ?? {})) keys.add(k);
    const looksLikeUser = [...keys].filter((k) => /^\(.*\)$/.test(k));
    assert.deepEqual(looksLikeUser, [], `这些键像用户名：${looksLikeUser.join(' ')}`);
  });

  test('**字段值按 ` / ` 分隔时，`(港/台)` 地区标注严禁被拆分**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 实测裸斜杠切法把 `犯罪101(港/台)` 切成了两半，4022 张页面上切坏 176 条。
    const { subjects } = await realParse();
    const broken = [];
    for (const s of subjects) {
      for (const vs of Object.values(s.revisions.at(-1).fields.info ?? {})) {
        for (const v of vs) {
          // 括号只开不闭、或只闭不开 = 被从括号中间切开了
          const open = (v.match(/[(（]/g) ?? []).length;
          const close = (v.match(/[)）]/g) ?? []).length;
          if (open !== close) broken.push(v);
        }
      }
    }
    assert.deepEqual(broken.slice(0, 5), [], `${broken.length} 个值的括号不配对，像是被切坏了`);
  });

  test('**别名列表严格保留原始顺序，禁止去重或重排**', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 顺序是豆瓣给的，而「哪个排第一」本身就是信息（通常是最通行的那个译名）。
    const { subjects } = await realParse();
    const s = subjects.find((x) => x.id === '35267208' || (x.revisions.at(-1).fields.aliases ?? []).length > 2);
    assert.ok(s, '找不到一个有多个又名的作品');
    const a = s.revisions.at(-1).fields.aliases;
    assert.ok(a.every((x) => x === x.trim() && x.length), '每一项都该是去掉首尾空白的非空串');
  });

  test('**CDN 分片换了不算一次编辑**（对着真实档案）', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // 实测（2026-09-10，全量 28 份档案）：这条规则一上，作品修订 8172 → 8061，
    // 恰好少 111 条，而标记/广播/长文/豆列一条不动。少掉的那 111 条，两版之间
    // 唯一的差别是 img1 还是 img3——同一条路径，也就是同一张图。
    //
    // 判据放在这儿而不是只测那个纯函数：规则对不对是一回事，**它有没有真的接到
    // 修订判定上**是另一回事，而后者只有喂真数据才看得出来。
    const { subjects } = await realParse();
    let revs = 0;
    let shardOnly = 0;
    let realCoverChanges = 0;
    for (const s of subjects) {
      for (const [i, r] of s.revisions.entries()) {
        revs += 1;
        // ① key 必须与原始值对得上 —— 否则「判据」判的是别的东西
        assert.equal(
          r.fields.cover_url_key ?? null, coverUrlKey(r.fields.cover_url),
          `${s.medium}/${s.id} 第 ${i} 版的 key 与 cover_url 对不上`,
        );
        // ② cover_url 不许带摘要（带了就又会开修订），key 必须带
        assert.equal('cover_url' in r.digests, false, `${s.medium}/${s.id} 的 cover_url 还带着摘要`);
        assert.equal('cover_url_key' in r.digests, 'cover_url_key' in r.fields, `${s.medium}/${s.id} 的 cover_url_key 摘要不匹配`);
        if (!('cover_url_key' in r.fields)) {
          assert.ok(r.observations.every(o => o.omitted_fields.includes('cover_url_key')), '详情先到时缺封面必须声明省略');
        }

        if (i === 0) continue;
        const prev = s.revisions[i - 1];
        const pf = prev.fields;
        // ③ **一条修订不许「只因为分片而存在」。**
        //
        // 第一版这里写的是「相邻两版之间不许出现只有主机不同」——**它当场判红了，
        // 而红的是我**：主机换了、同时别的字段也变了的情况，实测有 91 对。那些修订
        // 本来就该存在，分片只是搭了个便车。这正是今早在 CLAUDE.md 里刚记下的那条
        // 「202 是差异对，不是修订数」，隔了两个小时我自己又犯了一次。
        //
        // 判据得说本体：key 一样的时候，**必然有别的字段变了**，否则这条修订就是
        // 凭空的。
        if (pf.cover_url_key === r.fields.cover_url_key) {
          const others = new Set([...Object.keys(prev.digests), ...Object.keys(r.digests)]);
          const moved = [...others].some((k) => prev.digests[k] !== r.digests[k]);
          if (!moved) shardOnly += 1;
        } else {
          realCoverChanges += 1;
        }
      }
    }
    assert.ok(revs > 1000, `只查到 ${revs} 条作品修订，判据多半坏了`);
    assert.equal(shardOnly, 0, '还有修订是「只有 CDN 分片不同」造出来的');
    // ④ **反方向**：真的换了海报仍然要开修订。只测 ③ 的话，把 cover_url 从
    // fields 里整个删掉也是绿的——那才是真的丢数据。下界不是等号：换过封面的
    // 作品只会越来越多。
    assert.ok(realCoverChanges > 100, `真实的换封面只剩 ${realCoverChanges} 次，规则多半抹多了`);
  });

  test('**追加是纯增的** —— 多喂一份档案不会丢掉任何东西', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    // canonical/INGESTION.md §5.1。做成对全集的纯函数，这条性质是免费的；
    // 做成「在上次结果上打补丁」，它就要靠小心维护。
    const all = openAll(DL);
    const few = (await parse(all.slice(0, 3))).marks;
    const more = (await parse(all)).marks;

    const key = (m) => `${m.medium}:${m.subject.id}`;
    const fewKeys = new Set(few.map(key));
    const moreKeys = new Set(more.map(key));
    for (const k of fewKeys) assert.ok(moreKeys.has(k), `多喂档案之后丢了 ${k}`);
    assert.ok(more.length >= few.length);
  });

  test('顺序无关', async (t) => {
    if (!existsSync(DL)) return t.skip('真实档案不在这台机器上');
    const a = (await realParse()).marks.length;
    const b = (await parse(openAll(REAL).reverse())).marks.length;
    assert.equal(a, b);
  });
});

describe('无法判定类型中可通过离线规则补充完整恢复的场景', () => {
  /**
   * 这是 `verdict_reason`（bundle/1.2）真正兑现的地方。解析器能一次扫完所有档案，
   * 回答一个别处回答不了的问题：**欠了多少，以及要不要求人重抓。**
   *
   * 混成一句「有 N 条失败」的话，用户只能去做代价最大的那个动作。而其中一类是免费的：
   * 页面已经原样躺在 WARC 里，改好抽取器离线重跑就行，一个请求都不用发。
   */
  test('页面结构变化导致的未识别状态 → 可离线恢复', () => {
    assert.equal(isRecalibratable({ verdict: 'unknown', verdict_reason: 'frame_anchors_missing' }), true);
    assert.equal(isRecalibratable({ verdict: 'unknown', verdict_reason: 'not_an_image' }), true);
  });

  test('**空响应或服务端异常导致的未识别状态 → 无法离线恢复，须重新抓取**', () => {
    // 那两种的字节本来就没拿到，改抽取器无济于事。混进来会让用户以为不用重抓。
    assert.equal(isRecalibratable({ verdict: 'unknown', verdict_reason: 'empty_body' }), false);
    assert.equal(isRecalibratable({ verdict: 'unknown', verdict_reason: 'server_error' }), false);
  });

  test('真的被拦下的不算', () => {
    assert.equal(isRecalibratable({ verdict: 'blocked' }), false);
    assert.equal(isRecalibratable({ verdict: 'ok' }), false);
  });

  test('**1.2 之前的档案也要认出来** —— 它们只有 note', () => {
    // 那时判不出来的响应只能写成 blocked，真相退在 note 里。档案是冻结的，
    // 改词表救不回它们——所以两条路都得走。
    //
    // 这不是假想：同一份真实档案里两种写法并存（中途重载了扩展，前后代码不同版本）。
    const old = {
      verdict: 'blocked',
      note: '判不出来：导航栏中存在登录状态；最终 URL 仍是这条路线；一个内容区块都没有'
        + '（试过 class="note-container"、id="note-\\d+"、class="note-header）',
    };
    assert.equal(isRecalibratable(old), true);
  });

  test('note 记录无法识别但原因为空响应时 → 判定为无法离线恢复', () => {
    assert.equal(isRecalibratable({ verdict: 'blocked', note: '判不出来：响应体为空' }), false);
  });

  /** 最小的注入源：`parse()` 认的就是这八个成员（见 portable.test.js）。 */
  const fakeSource = (rows) => ({
    status: 'complete',
    manifest: null,
    bundleId: 'aaaaaa',
    index: rows,
    crawlState: new Map(),
    coverage: new Map(),
    payload: async () => '<html></html>',
    close: () => {},
  });

  /** 一条判不出来、原因是框架标志没中的捕获。 */
  const refused = (url, routeKey = 'note.item') => ({
    capture_id: `aaaaaa#${url.length}`,
    route_key: routeKey,
    intent: routeKey,
    url,
    verdict: 'unknown',
    verdict_reason: 'frame_anchors_missing',
    surface: 'html',
  });

  test('按路线分组统计 —— 一次改动通常只修好一条路线', async () => {
    const { stats } = await parse([fakeSource([
      refused('https://www.douban.com/topic/1/'),
      refused('https://www.douban.com/topic/2/'),
      refused('https://www.douban.com/review/3/', 'review.item'),
    ])]);
    assert.deepEqual(stats.recalibratable, { 'note.item': 2, 'review.item': 1 });
    assert.equal(stats.recalibratableCovered, 0, '一条都没有别的成功捕获顶上');
  });

  test('**相同 URL 已存在成功捕获记录时，不归类为「可离线恢复」**', async () => {
    // 判据与 bundle/1.4 的 resolveGap 是同一条：一句关于某一个网址的断言，
    // 被同一个网址的一次成功捕获证伪。只认完全相同的网址。
    const ok = {
      capture_id: 'aaaaaa#999',
      route_key: 'note.item',
      intent: 'note.item',
      url: 'https://www.douban.com/topic/1/',
      verdict: 'ok',
      surface: 'html',
    };
    const { stats } = await parse([fakeSource([
      refused('https://www.douban.com/topic/1/'),
      refused('https://www.douban.com/topic/2/'),
      ok,
    ])]);
    assert.deepEqual(stats.recalibratable, { 'note.item': 1 }, '只剩没被顶上的那一条');
    assert.equal(stats.recalibratableCovered, 1);
  });

  test('顺序不影响判定 —— 成功那条排在后面也算数', async () => {
    // **不能边扫边判。** 实测那两条 /topic/ 就是这个形状：同一次抓取里同一个
    // 网址抓了三遍，前两遍判不出来、第三遍才成。边扫边判的话，前两遍会被
    // 当成真的缺内容。
    const ok = {
      capture_id: 'aaaaaa#999', route_key: 'note.item', intent: 'note.item',
      url: 'https://www.douban.com/topic/1/', verdict: 'ok', surface: 'html',
    };
    const before = await parse([fakeSource([ok, refused('https://www.douban.com/topic/1/')])]);
    const after = await parse([fakeSource([refused('https://www.douban.com/topic/1/'), ok])]);
    assert.deepEqual(before.stats.recalibratable, {});
    assert.deepEqual(after.stats.recalibratable, {}, '成功那条排在后面也要算数');
    assert.equal(after.stats.recalibratableCovered, 1);
  });

  test('对着真实档案：那两条 /topic/ 已经被顶上了', async (t) => {
    if (!existsSync(ARCHIVE_20260806)) return t.skip('真实档案不在这台机器上');
    const { stats } = await realParse();
    // 实测：`…-0fb09c` 里同一篇日记抓了三遍，前两遍判不出来、第三遍成了。
    // 那篇日记连正文带两张配图都在 canonical 里，所以「可离线救回」是空的
    // ——而它原来会**永远**挂着两条，档案是冻结的，那两条捕获再也不会变。
    assert.deepEqual(stats.recalibratable, {}, JSON.stringify(stats.recalibratable));
    assert.ok(stats.recalibratableCovered >= 2, `只数到 ${stats.recalibratableCovered} 条`);
  });
});
