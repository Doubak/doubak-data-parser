import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { extractMarks } from '../src/extract.js';
import { parse } from '../src/parse.js';

// 20261011T113553Z-6dd948#000044 的 common-item 结构，内容已替换；
// 操作栏可被删除或插入访问者评分，以模拟公开页面差异，不冒充真实跨账号样本。
const item = ({ rating = 4, comment = '好', operations = '' } = {}) => `<div class="common-item">
  <div class="pic"><a href="https://www.douban.com/game/123/"><img src="https://img1.doubanio.com/lpic/s1.jpg"></a></div>
  <div class="content"><div class="title"><a href="https://www.douban.com/game/123/">游戏</a></div>
  <div class="desc">PC / 角色扮演<div class="rating-info">
    ${rating == null ? '' : `<span class="rating-star allstar${rating}0"></span>`}
    <span class="date">2026-10-01</span></div></div>
  ${comment == null ? '' : `<div>${comment}</div>`}${operations}</div></div>`;

test('游戏公开列表无修改按钮仍保留目标的评分、单字短评', () => {
  const [mark] = extractMarks(item(), 'game').marks;
  assert.equal(mark.rating, 4);
  assert.equal(mark.comment, '好');
});

test('目标评分与访问者操作控件冲突时只读正文星级', () => {
  const [mark] = extractMarks(item({ operations: '<div class="user-operation"><a data-rating="1">收藏</a></div>' }), 'game').marks;
  assert.equal(mark.rating, 4);
});

test('末项缺失评分和短评时，不从条目外的访问者表单、推荐区补值', () => {
  const html = item({ rating: null, comment: null })
    + '<div><div class="rating-info"><span class="rating-star allstar50"></span></div><div>访问者短评</div><a data-rating="5">修改</a></div>';
  const [mark] = extractMarks(html, 'game').marks;
  assert.equal(mark.rating, null);
  assert.equal(mark.comment, null);
});

test('条目闭合不完整时不把页尾当标记正文', () => {
  assert.equal(extractMarks(item().slice(0, -6), 'game').marks.length, 0);
});

// 2026-12 新版游戏标记列表（game-interest-list）结构，字段名与 DOM 层级对齐实测样本。
const newItem = ({
  id = '39029852',
  title = '示例游戏',
  meta = '2026-10-06 / 冒险 / 大型多人在线',
  communityRating = '7.9',
  rating = 5,
  date = '2026-10-16',
  tags = ['2026', '韩国', '冒险'],
  adjacentTags = false,
  comment = '很好玩',
  includeCommentDiv = true,
  extraBareDiv = false,
  selfOps = true,
  operations = null,
  tombstone = false,
} = {}) => {
  const poster = tombstone
    ? `<div class="game-poster"><img src="https://asset.doubanio.com/cuphead/ilmen-static/pics/subject/game_normal.png" alt="未知游戏"></div>`
    : `<a class="game-poster" href="https://www.douban.com/game/${id}/"><img src="https://img9.doubanio.com/lpic/s1.jpg" alt="${title}"></a>`;
  const titleHtml = tombstone
    ? '<div class="game-title">未知游戏</div>'
    : `<div class="game-title"><a href="https://www.douban.com/game/${id}/">${title}</a></div>`;
  const tagLinks = tags == null ? '' : (
    `<span class="tags">标签:${adjacentTags ? '' : '\n      '}`
    + tags.map((t) => `<a href="?action=collect&amp;tag=${encodeURIComponent(t)}" class="">${t}</a>`).join(adjacentTags ? '' : '\n      ')
    + '</span>'
  );
  const ops = operations ?? (selfOps
    ? `<div class="user-operation"><a class="j a_collect_btn" href="/j/ilmen/thing/${id}/interest">修改</a><a class="js-remove-collect" data-url="/j/ilmen/thing/${id}/interest">删除</a></div>`
    : `<div class="user-operation"><a class="collect-btn" data-rating="1" rel="nofollow">我想玩</a></div>`);
  return `<li>
    ${poster}
    <div class="game-info">
      ${titleHtml}
      ${tombstone || meta == null ? '' : `<div class="game-meta">${meta}</div>`}
      ${tombstone || communityRating == null ? '' : `<div class="game-ratings"><strong>${communityRating}</strong> 71人评价</div>`}
      ${tombstone ? '' : '<div class="game-explore-platforms"><span>PC</span></div>'}
      <div class="rating-info">
        ${rating == null ? '' : `<span class="rating-star allstar${rating}0"></span>`}
        <span class="date">${date}</span>
        ${tagLinks}
      </div>
      ${includeCommentDiv ? `<div class="game-interest-comment">${comment ?? ''}</div>` : ''}
      ${extraBareDiv ? '<div>不该被当成短评的裸块</div>' : ''}
      ${ops}
    </div>
  </li>`;
};

const wrapNewList = (items, trailing = '') => `<div class="game-list game-interest-list"><ul>
  ${items}
</ul></div>${trailing}`;

describe('2026-12 新版游戏标记列表（game-interest-list）', () => {
  test('本人玩过/想玩列表：评分、链接包裹标签、多行短评、空短评、game-meta 与 upstreamId', () => {
    const html = wrapNewList([
      newItem({
        id: '39029852',
        title: 'Run &amp; Gun',
        rating: 5,
        tags: ['2026', 'R&amp;B', '冒险'],
        comment: '第一行\r\n第二行 &amp; 结尾',
      }),
      newItem({
        id: '35810623',
        title: '想玩示例',
        rating: null,
        tags: null,
        comment: '',
      }),
      newItem({
        id: '35810624',
        title: '相邻标签且无短评容器',
        rating: 4,
        tags: ['2025', '动作'],
        adjacentTags: true,
        includeCommentDiv: false,
        extraBareDiv: true,
      }),
    ].join('\n'), '<script type="text/html" id="template-collect-popup"><div class="item item-tags"><label>标签</label></div></script>');

    const res = extractMarks(html, 'game');
    assert.equal(res.containers, 3);
    assert.equal(res.idless, 0);
    assert.equal(res.marks.length, 3);

    const [a, b, c] = res.marks;
    assert.equal(a.subjectId, '39029852');
    assert.equal(a.upstreamId, '39029852');
    assert.equal(a.title, 'Run & Gun');
    assert.equal(a.date, '2026-10-16');
    assert.equal(a.rating, 5);
    assert.deepEqual(a.tags, ['2026', 'R&B', '冒险']);
    assert.equal(a.comment, '第一行\r\n第二行 & 结尾');
    assert.equal(a.rawMeta, '2026-10-06 / 冒险 / 大型多人在线');
    assert.equal(a.subjectUrl, 'https://www.douban.com/game/39029852/');
    assert.equal(a.upstreamDeleted, false);

    assert.equal(b.rating, null);
    assert.equal(b.tags, null);
    assert.equal(b.comment, null);

    assert.deepEqual(c.tags, ['2025', '动作'], '无空白相邻的 </a><a> 标签不得粘连');
    assert.equal(c.comment, null, '新版缺少 .game-interest-comment 时不得回退到裸 div');
  });

  test('第三方公开列表：保留目标评分、无评分返回 null、忽略社区均分与访问者操作按钮', () => {
    const html = wrapNewList([
      newItem({ id: '10757234', rating: 3, communityRating: '9.4', selfOps: false, tags: ['PS2', 'ACT'], comment: '第三方短评' }),
      newItem({ id: '26881978', rating: null, communityRating: '8.1', selfOps: false, tags: ['FC'], comment: '' }),
    ].join('\n'));
    const { marks } = extractMarks(html, 'game');
    assert.equal(marks.length, 2);
    assert.equal(marks[0].rating, 3);
    assert.equal(marks[0].upstreamId, null);
    assert.deepEqual(marks[0].tags, ['PS2', 'ACT']);
    assert.equal(marks[0].comment, '第三方短评');
    assert.equal(marks[1].rating, null, '未打分条目不得误读社区均分或访问者 data-rating');
    assert.equal(marks[1].comment, null);
  });

  test('墓碑条目（未知游戏 + asset.doubanio.com 占位图）：保留 id、评分、标签与短评', () => {
    const html = wrapNewList(newItem({
      id: '37364867',
      tombstone: true,
      rating: 4,
      date: '2025-07-19',
      tags: ['中国', '文字冒险'],
      comment: '被删条目的用户短评',
    }));
    const [mark] = extractMarks(html, 'game').marks;
    assert.equal(mark.subjectId, '37364867');
    assert.equal(mark.upstreamId, '37364867');
    assert.equal(mark.title, null);
    assert.equal(mark.subjectUrl, null);
    assert.equal(mark.rawMeta, null);
    assert.equal(mark.rating, 4);
    assert.deepEqual(mark.tags, ['中国', '文字冒险']);
    assert.equal(mark.comment, '被删条目的用户短评');
    assert.equal(mark.upstreamDeleted, true);
  });

  test('外层列表或条目闭合不完整时不把页尾表单当标记正文', () => {
    const trailing = '<div><div class="rating-info"><span class="rating-star allstar50"></span></div><div class="game-interest-comment">页尾表单</div></div>';
    const full = wrapNewList(newItem({ rating: null, comment: '' }), trailing);
    const [ok] = extractMarks(full, 'game').marks;
    assert.equal(ok.rating, null);
    assert.equal(ok.comment, null);

    // 外层 game-interest-list 未闭合
    assert.equal(extractMarks(wrapNewList(newItem()).slice(0, -6), 'game').marks.length, 0);
    // 单个 li 未闭合
    const unclosedLi = `<div class="game-list game-interest-list"><ul>${newItem().slice(0, -5)}</ul></div>`;
    assert.equal(extractMarks(unclosedLi, 'game').marks.length, 0);
  });

  test('旧版 common-item 与新版 game-interest-list 跨批次归并，未改动标记不制造伪修订', async () => {
    const oldHtml = `<div class="game-list">
      <div class="common-item">
        <div class="pic"><a href="https://www.douban.com/game/39029852/"><img src="https://img9.doubanio.com/lpic/s1.jpg"></a></div>
        <div class="content"><div class="title"><a href="https://www.douban.com/game/39029852/">示例游戏</a></div>
        <div class="desc">PC / 冒险<div class="rating-info"><span class="rating-star allstar50"></span><span class="date">2026-10-16</span><span class="tags">标签: 2026 韩国 冒险</span></div></div>
        <div>很好玩</div>
        <div class="user-operation"><a class="js-remove-collect" data-url="/j/ilmen/thing/39029852/interest">删除</a></div></div>
      </div>
      <div class="common-item">
        <div class="pic"><img src="https://img1.doubanio.com/cuphead/ilmen-static/pics/subject/game_normal.png"></div>
        <div class="content"><div class="title">未知游戏</div>
        <div class="desc"><div class="rating-info"><span class="rating-star allstar40"></span><span class="date">2025-07-19</span><span class="tags">标签: 中国 文字冒险</span></div></div>
        <div>被删条目的用户短评</div>
        <div class="user-operation"><a class="js-remove-collect" data-url="/j/ilmen/thing/37364867/interest">删除</a></div></div>
      </div>
    </div>`;

    const newHtml = wrapNewList([
      newItem({ id: '39029852', title: '示例游戏', rating: 5, date: '2026-10-16', tags: ['2026', '韩国', '冒险'], comment: '很好玩' }),
      newItem({ id: '37364867', tombstone: true, rating: 4, date: '2025-07-19', tags: ['中国', '文字冒险'], comment: '被删条目的用户短评' }),
    ].join('\n'));

    const makeSource = (bundleId, observedAt, html) => {
      const routeKey = 'interest.game.collect';
      return {
        bundleId,
        status: 'complete',
        manifest: { bundle_id: bundleId, account: { user_id: '10001', username: 'example' } },
        index: [{
          capture_id: `${bundleId}#000001`,
          url: 'https://www.douban.com/people/example/games?action=collect&start=0',
          route_key: routeKey,
          intent: 'interest.list.game.collect',
          surface: 'html',
          verdict: 'ok',
          observed_at: observedAt,
        }],
        crawlState: new Map([[routeKey, { route_key: routeKey, contiguous: true, gaps: [], enumeration: 'full', advanced: true }]]),
        coverage: new Map(),
        payload: () => html,
        close() {},
      };
    };

    const out = await parse([
      makeSource('20261205T000000Z-aaaaaa', '2026-12-05T00:00:00Z', oldHtml),
      makeSource('20261218T000000Z-bbbbbb', '2026-12-18T00:00:00Z', newHtml),
    ]);
    assert.equal(out.marks.length, 2);
    for (const mark of out.marks) {
      assert.equal(mark.revisions.length, 1, `游戏 ${mark.subject.id} 跨新旧版式归并时不应产生伪修订`);
      assert.equal(mark.revisions[0].observations.length, 2);
    }
    const tomb = out.marks.find((m) => m.subject.id === '37364867');
    assert.equal(tomb.subject.upstream_deleted, true);
    assert.equal(tomb.revisions[0].fields.rating, 4);
    assert.deepEqual(tomb.revisions[0].fields.tags, ['中国', '文字冒险']);
  });
});
