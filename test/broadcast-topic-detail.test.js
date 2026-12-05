import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBroadcasts,
  extractBroadcastTopicDetail,
  personalTopicId,
  personalTopicIdentity,
} from '../src/extract-broadcast.js';
import { parse, PARSER_VERSION } from '../src/parse.js';

const OWNER = '111';
const VIEWER = '999';
const SID = '9001';
const TOPIC_ID = '7001';
const TOPIC_URL = `https://www.douban.com/topic/${TOPIC_ID}/?_spm_id=example&_dtcc=1`;
const TIMELINE_IMG = 'https://img1.doubanio.com/view/status/raw/public/timeline1.jpg';
const DETAIL_IMG_1 = 'https://img3.doubanio.com/view/group_topic/l/public/embed1.jpg';
const DETAIL_IMG_2 = 'https://img3.doubanio.com/view/group_topic/l/public/embed2.webp';

function makeTimelineHtml({
  sid = SID,
  uid = OWNER,
  topicId = TOPIC_ID,
  atypecn = '动态',
  title = '',
  excerpt = '截断后的长广播开头...',
  truncated = true,
  images = [],
  replyCount = 0,
} = {}) {
  const fullLink = truncated
    ? `...<a href="https://www.douban.com/topic/${topicId}/?_spm_id=example&amp;_dtcc=1">（全文）</a>`
    : '';
  const photosScript = images.length
    ? `<div class="pics-wrapper"><script>var photos = ${JSON.stringify(
        images.map((url) => ({ image: { raw: { url } } })),
      )};</script></div>`
    : '';
  return `
<div class="new-status status-wrapper" data-uid="${uid}" data-sid="${sid}" data-aid="${topicId}" data-atype="topic" data-atypecn="${atypecn}" data-subtype="personal">
  <div class="status-item" data-uid="${uid}" data-sid="${sid}" data-aid="${topicId}" data-atype="topic" data-atypecn="${atypecn}" data-subtype="personal">
    <div class="mod">
      <div class="hd">
        <div class="text">
          <a href="https://www.douban.com/people/${uid}/?_dtcc=1" class="lnk-people">示例作者</a>
          <span type="topic">说：</span>
        </div>
      </div>
      <div class="bd">
        <div class="content">
          <div class="title">
            <a href="https://www.douban.com/topic/${topicId}/?_spm_id=example&amp;_dtcc=1" }="">${title}</a>
          </div>
          <blockquote>
            <p style="white-space: pre-line;">${excerpt}${fullLink}</p>
          </blockquote>
          ${photosScript}
        </div>
        <div class="actions">
          <span class="created_at" title="2026-10-15 00:40:57">
            <a href="https://www.douban.com/topic/${topicId}/?_spm_id=example&amp;_dtcc=1">10月15日</a>
          </span>
          <a href="https://www.douban.com/topic/${topicId}/?_spm_id=example&amp;_dtcc=1" class="btn btn-action-reply new-reply " data-count="${replyCount}">回应</a>
        </div>
      </div>
    </div>
  </div>
</div>`;
}

function makeTopicDetailHtml({
  topicId = TOPIC_ID,
  authorId = OWNER,
  viewerId = VIEWER,
  title = '',
  richHtml = '<p data-align="left">完整长广播第一段</p>\n              <p data-align="left">第二段正文。</p>',
  multilineAuthor = true,
  authorIntro = '简介含花括号 {test} 与 "引号"',
  service = 'group',
  includeFrame = true,
} = {}) {
  const authorObj = {
    id: authorId,
    uid: 'author_slug',
    name: '示例作者',
    intro: authorIntro,
    is_friend: true,
  };
  const authorJson = multilineAuthor
    ? JSON.stringify(authorObj, null, 2).split('\n').map((l, i) => (i === 0 ? l : `          ${l}`)).join('\n')
    : JSON.stringify(authorObj);
  const frameAttr = includeFrame ? 'class="personal-topic" id="topic-content"' : 'class="group-topic" id="other"';
  return `
<link rel="canonical" href="https://www.douban.com/topic/${topicId}/">
<div id="content">
  <div class="article">
    <h1 class="topic-title">${title}</h1>
    <div ${frameAttr}>
      <div class="article-main">
        <div class="article-meta">
          <a href="https://www.douban.com/people/author_slug/" class="author-name">示例作者</a> 说：
          <div class="topic-meta">
            <span class="create-time">2026-10-15 00:40:57</span>
            <span class="ip-location">上海</span>
          </div>
        </div>
        <div class="topic-content">
          <div class="rich-content topic-richtext">
            ${richHtml}
          </div>
        </div>
      </div>
    </div>
    <div id="comments" class="comment-list"></div>
    <script type="text/javascript">
      var FRODO_API_PREFIX = "https://m.douban.com/rexxar";
      var _COMMENTS_CONFIG = {
        'service': '${service}',
        'app': 'group',
        'useCustomApi': true,
        'customApi': {
          'comments': FRODO_API_PREFIX + '/api/v2/group/topic/:topic_id/comments',
        },
        'start': 0,
        'count': 20,
        'user': {
          "id": "${viewerId}",
          "uid": "${viewerId}"
        },
        'author': ${authorJson},
        'target': {
          'id': '${topicId}',
          'title': ${JSON.stringify(title)},
          'is_enable_reply_comment': JSON.parse(true),
        },
        'needEscape': true
      }
    </script>
  </div>
</div>`;
}

function makeSource(bundleId, rows, payloads, { account = { user_id: OWNER, username: 'example' }, scope } = {}) {
  return {
    bundleId,
    status: 'complete',
    manifest: {
      bundle_id: bundleId,
      ...(account ? { account } : {}),
      crawl_scope: scope ?? { visibility: 'public', operator_mode: 'authenticated', operator_user_id: VIEWER },
    },
    index: rows,
    crawlState: new Map(),
    coverage: new Map(),
    close() {},
    payload(row) {
      const html = payloads.get(row.capture_id);
      if (html === undefined) throw new Error(`unexpected payload read: ${row.capture_id}`);
      return html;
    },
  };
}

test('fullTextUrl decodes HTML entities (&amp;_dtcc=1) on levee1-shaped untitled personal-topic card', () => {
  const { broadcasts } = extractBroadcasts(makeTimelineHtml(), OWNER);
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].sid, SID);
  assert.equal(broadcasts[0].title, null);
  assert.equal(broadcasts[0].text, '截断后的长广播开头......');
  assert.equal(broadcasts[0].fullTextUrl, TOPIC_URL);
  assert.ok(!broadcasts[0].fullTextUrl.includes('&amp;'));
  assert.equal(personalTopicId(broadcasts[0].fullTextUrl), TOPIC_ID);
});

test('personalTopicIdentity parses both multiline and single-line author JSON without reading viewer user.id', () => {
  const multi = personalTopicIdentity(makeTopicDetailHtml({ multilineAuthor: true }));
  assert.deepEqual(multi, { ownerUserId: OWNER, topicId: TOPIC_ID });

  const single = personalTopicIdentity(makeTopicDetailHtml({ multilineAuthor: false }));
  assert.deepEqual(single, { ownerUserId: OWNER, topicId: TOPIC_ID });

  assert.equal(personalTopicIdentity(makeTopicDetailHtml({ service: 'note' })), null);
});

test('extractBroadcastTopicDetail extracts paragraphs, links, lists, and embedded images with invariant textParts', () => {
  const richHtml = `
    <script>window.evil = "must not leak";</script>
    <style>.hidden { display: none; }</style>
    <p data-align="left">第一段含<a href="https://www.douban.com/link2/?url=https%3A%2F%2Fexample.org%2Fdoc%3Fa%3D1%26b%3D2&amp;link2key=abc">外链</a>和<br/>软换行</p>
    <div class="image-container image-float-center">
      <div class="image-wrapper">
        <img src="${DETAIL_IMG_1}" width="500">
      </div>
      <div class="image-caption">配图一说明</div>
    </div>
    <p data-align="left">第二段提到 <a href="https://www.douban.com/people/friend/">@好友</a> 与重复图</p>
    <div class="image-wrapper"><img src="${DETAIL_IMG_1}"><img src="${DETAIL_IMG_2}"><img src="https://evil.example/x.jpg"></div>
    <ul>
      <li>要点一</li>
      <li>要点二</li>
    </ul>`;
  const detail = extractBroadcastTopicDetail(makeTopicDetailHtml({ richHtml }), TOPIC_URL, OWNER);
  assert.ok(detail);
  assert.equal(detail.topicId, TOPIC_ID);
  assert.equal(detail.hasTitle, true);
  assert.equal(detail.title, null);
  assert.deepEqual(detail.images, [DETAIL_IMG_1, DETAIL_IMG_2]);
  assert.doesNotMatch(detail.text, /must not leak|display: none|!\[\]\(/);
  // Pretty-printed HTML indentation before <p> must never turn paragraph 2 into indented code.
  assert.doesNotMatch(detail.text, /\n {4,}/);
  assert.match(detail.text, /第一段含外链和\n软换行\n\n配图一说明\n\n第二段提到 @好友 与重复图\n\n- 要点一\n- 要点二/);
  assert.ok(Array.isArray(detail.textParts));
  assert.equal(detail.textParts.map((p) => p.text).join(''), detail.text);
  assert.deepEqual(
    detail.textParts.filter((p) => p.url),
    [
      { text: '外链', url: 'https://example.org/doc?a=1&b=2' },
      { text: '@好友', url: 'https://www.douban.com/people/friend/' },
    ],
  );
});

test('extractBroadcastTopicDetail rejects spoofed author, mismatched topic id, wrong frame, and non-topic URL', () => {
  assert.equal(extractBroadcastTopicDetail(makeTopicDetailHtml({ authorId: '222' }), TOPIC_URL, OWNER), null);
  assert.equal(extractBroadcastTopicDetail(makeTopicDetailHtml({ topicId: '8888' }), TOPIC_URL, OWNER), null);
  assert.equal(extractBroadcastTopicDetail(makeTopicDetailHtml({ includeFrame: false }), TOPIC_URL, OWNER), null);
  assert.equal(extractBroadcastTopicDetail(makeTopicDetailHtml(), 'https://www.douban.com/note/7001/', OWNER), null);
  assert.equal(extractBroadcastTopicDetail(makeTopicDetailHtml({ richHtml: '   ' }), TOPIC_URL, OWNER), null);
});

test('parse() completes truncated personal-topic broadcast, prevents timeline ping-pong, and records real edits', async () => {
  const b1 = '20261015T140000Z-aaaaaa';
  const b2 = '20261016T140000Z-bbbbbb';
  const b3 = '20261017T140000Z-cccccc';

  const timelineRow1 = {
    capture_id: `${b1}#000001`, intent: 'broadcast.timeline', route_key: 'broadcast.timeline',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:00:00+08:00',
    url: 'https://www.douban.com/people/example/statuses?p=1',
  };
  const detailRow1 = {
    capture_id: `${b1}#000002`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:01:00+08:00',
    url: TOPIC_URL,
  };
  const timelineRow2 = {
    capture_id: `${b2}#000001`, intent: 'broadcast.timeline', route_key: 'broadcast.timeline',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-16T22:00:00+08:00',
    url: 'https://www.douban.com/people/example/statuses?p=1',
  };
  const detailRow2Same = {
    capture_id: `${b2}#000002`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-16T22:01:00+08:00',
    url: TOPIC_URL,
  };
  const detailRow3Edit = {
    capture_id: `${b3}#000001`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-17T22:00:00+08:00',
    url: TOPIC_URL,
  };

  const timelineHtml = makeTimelineHtml({ images: [TIMELINE_IMG] });
  const detailHtmlV1 = makeTopicDetailHtml({
    richHtml: `<p>完整第一段</p><p>第二段带<a href="https://example.org/v1">链接</a></p><div class="image-wrapper"><img src="${DETAIL_IMG_1}"></div>`,
  });
  const detailHtmlV2 = makeTopicDetailHtml({
    richHtml: `<p>编辑后的完整长广播</p><div class="image-wrapper"><img src="${DETAIL_IMG_2}"></div>`,
  });

  const s1 = makeSource(b1, [timelineRow1, detailRow1], new Map([
    [timelineRow1.capture_id, timelineHtml],
    [detailRow1.capture_id, detailHtmlV1],
  ]));
  const s2 = makeSource(b2, [timelineRow2, detailRow2Same], new Map([
    [timelineRow2.capture_id, timelineHtml],
    [detailRow2Same.capture_id, detailHtmlV1],
  ]));
  const s3 = makeSource(b3, [detailRow3Edit], new Map([
    [detailRow3Edit.capture_id, detailHtmlV2],
  ]));

  const out = await parse([s1, s2, s3]);
  assert.equal(out.broadcasts.length, 1);
  assert.equal(out.stats.rawOnlyCaptures.length, 0);

  const rec = out.broadcasts[0];
  assert.equal(rec.upstream_id, SID);
  assert.equal(rec.revisions.length, 3);
  assert.equal(rec.revisions[0].parser_version, PARSER_VERSION);

  // Rev 0: initial truncated timeline observation
  assert.equal(rec.revisions[0].fields.text_truncated, true);
  assert.equal(rec.revisions[0].fields.full_text_url, TOPIC_URL);
  assert.deepEqual(rec.revisions[0].fields.images, [TIMELINE_IMG]);

  // Rev 1: completed by detail v1; subsequent truncated timeline & unchanged detail append observations without ping-pong
  const rev1 = rec.revisions[1];
  assert.equal(rev1.fields.text_truncated, false);
  assert.equal(rev1.fields.full_text_url, TOPIC_URL);
  assert.equal(rev1.fields.text, '完整第一段\n\n第二段带链接');
  assert.equal(rev1.fields.text_parts.map((p) => p.text).join(''), rev1.fields.text);
  assert.deepEqual(rev1.fields.images, [TIMELINE_IMG, DETAIL_IMG_1]);
  assert.equal(rev1.observations.length, 3);
  assert.ok(rev1.observations[0].omitted_fields.includes('posted_at'));
  assert.deepEqual(rev1.observations[1].omitted_fields, ['text', 'text_parts', 'text_truncated', 'images']);
  assert.ok(rev1.observations[2].omitted_fields.includes('posted_at'));
  assert.equal(rev1.first_observed_at, '2026-10-15T22:01:00+08:00');
  assert.equal(rev1.last_observed_at, '2026-10-16T22:01:00+08:00');

  // Rev 2: genuine edit captured via refresh-editable
  const rev2 = rec.revisions[2];
  assert.equal(rev2.fields.text, '编辑后的完整长广播');
  assert.equal(rev2.fields.text_parts, null);
  assert.equal(rev2.fields.text_truncated, false);
  assert.deepEqual(rev2.fields.images, [TIMELINE_IMG, DETAIL_IMG_2]);

  // Order independence across bundle input orders
  const reversed = await parse([s3, s2, s1]);
  assert.deepEqual(reversed.broadcasts, out.broadcasts);
});

test('cross-bundle early detail (observed before timeline) merges cleanly and is input-order independent', async () => {
  const b1 = '20261015T140000Z-aaaaaa';
  const b2 = '20261016T140000Z-bbbbbb';
  const detailRow = {
    capture_id: `${b1}#000001`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:00:00+08:00',
    url: TOPIC_URL,
  };
  const timelineRow = {
    capture_id: `${b2}#000001`, intent: 'broadcast.timeline', route_key: 'broadcast.timeline',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-16T22:00:00+08:00',
    url: 'https://www.douban.com/people/example/statuses?p=1',
  };
  const sDetail = makeSource(b1, [detailRow], new Map([[detailRow.capture_id, makeTopicDetailHtml()]]));
  const sTimeline = makeSource(b2, [timelineRow], new Map([[timelineRow.capture_id, makeTimelineHtml()]]));

  const fwd = await parse([sDetail, sTimeline]);
  const rev = await parse([sTimeline, sDetail]);
  assert.deepEqual(fwd.broadcasts, rev.broadcasts);
  assert.equal(fwd.broadcasts.length, 1);
  assert.equal(fwd.broadcasts[0].revisions.length, 1);
  const r0 = fwd.broadcasts[0].revisions[0];
  assert.equal(r0.fields.text_truncated, false);
  assert.equal(r0.fields.text, '完整长广播第一段\n\n第二段正文。');
  assert.equal(r0.first_observed_at, '2026-10-15T22:00:00+08:00');
  assert.equal(r0.last_observed_at, '2026-10-16T22:00:00+08:00');
  assert.equal(r0.observations.length, 2);
});

test('formal /topic/ diary in longform is NOT overwritten into broadcasts; broadcast keeps truncation pointer', async () => {
  const b1 = '20261015T140000Z-aaaaaa';
  const noteRow = {
    capture_id: `${b1}#000001`, intent: 'note.item', route_key: 'note.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:00:00+08:00',
    url: `https://www.douban.com/topic/${TOPIC_ID}/`,
  };
  const timelineRow = {
    capture_id: `${b1}#000002`, intent: 'broadcast.timeline', route_key: 'broadcast.timeline',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:01:00+08:00',
    url: 'https://www.douban.com/people/example/statuses?p=1',
  };
  const detailRow = {
    capture_id: `${b1}#000003`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:02:00+08:00',
    url: TOPIC_URL,
  };
  const diaryHtml = makeTopicDetailHtml({ title: '一篇正式日记', richHtml: '<p>正式日记几千字正文</p>' });
  const src = makeSource(b1, [noteRow, timelineRow, detailRow], new Map([
    [noteRow.capture_id, diaryHtml],
    [timelineRow.capture_id, makeTimelineHtml({ atypecn: '日记', title: '一篇正式日记', excerpt: '日记摘要' })],
    [detailRow.capture_id, diaryHtml],
  ]));

  const out = await parse([src]);
  assert.equal(out.longform.length, 1);
  assert.equal(out.longform[0].upstream_id, TOPIC_ID);
  assert.equal(out.broadcasts.length, 1);
  const f = out.broadcasts[0].revisions.at(-1).fields;
  assert.equal(f.text_truncated, true);
  assert.equal(f.full_text_url, TOPIC_URL);
  assert.equal(f.text, '日记摘要...');
  assert.equal(out.stats.rawOnlyCaptures.length, 1);
  assert.equal(out.stats.rawOnlyCaptures[0].capture_id, detailRow.capture_id);
});

test('non-truncated topic, orphan detail, spoofed detail, and missing-owner detail never mutate or fabricate broadcasts', async () => {
  const b1 = '20261015T140000Z-aaaaaa';
  const b2 = '20261016T140000Z-bbbbbb';

  // 1) Non-truncated personal topic (e.g. captured via broadcastReplySnapshot) stays raw-only
  const tlNonTrunc = {
    capture_id: `${b1}#000001`, intent: 'broadcast.timeline', route_key: 'broadcast.timeline',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:00:00+08:00',
    url: 'https://www.douban.com/people/example/statuses?p=1',
  };
  const detailNonTrunc = {
    capture_id: `${b1}#000002`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:01:00+08:00',
    url: TOPIC_URL,
  };
  // 2) Orphan detail (topic 7999 has no timeline card)
  const detailOrphan = {
    capture_id: `${b1}#000003`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:02:00+08:00',
    url: 'https://www.douban.com/topic/7999/',
  };
  // 3) Spoofed author detail for truncated topic 7002
  const tlTrunc = {
    capture_id: `${b1}#000004`, intent: 'broadcast.timeline', route_key: 'broadcast.timeline',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:03:00+08:00',
    url: 'https://www.douban.com/people/example/statuses?p=2',
  };
  const detailSpoofed = {
    capture_id: `${b1}#000005`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-15T22:04:00+08:00',
    url: 'https://www.douban.com/topic/7002/',
  };
  // 4) Detail in bundle without manifest.account.user_id (must not trust adopted account)
  const detailNoOwner = {
    capture_id: `${b2}#000001`, intent: 'broadcast.item', route_key: 'broadcast.item',
    surface: 'html', verdict: 'ok', observed_at: '2026-10-16T22:00:00+08:00',
    url: 'https://www.douban.com/topic/7002/',
  };

  const s1 = makeSource(b1, [tlNonTrunc, detailNonTrunc, detailOrphan, tlTrunc, detailSpoofed], new Map([
    [tlNonTrunc.capture_id, makeTimelineHtml({ sid: '9001', topicId: TOPIC_ID, excerpt: '短正文', truncated: false })],
    [detailNonTrunc.capture_id, makeTopicDetailHtml({ topicId: TOPIC_ID, richHtml: '<p>不该覆写短正文</p>' })],
    [detailOrphan.capture_id, makeTopicDetailHtml({ topicId: '7999', richHtml: '<p>孤儿详情</p>' })],
    [tlTrunc.capture_id, makeTimelineHtml({ sid: '9002', topicId: '7002', excerpt: '截断正文' })],
    [detailSpoofed.capture_id, makeTopicDetailHtml({ topicId: '7002', authorId: '222', richHtml: '<p>冒名顶替</p>' })],
  ]));
  const s2 = makeSource(b2, [detailNoOwner], new Map([
    [detailNoOwner.capture_id, makeTopicDetailHtml({ topicId: '7002', authorId: OWNER, richHtml: '<p>无主档案不应合入</p>' })],
  ]), { account: null });

  const out = await parse([s1, s2]);
  assert.equal(out.broadcasts.length, 2);
  const b9001 = out.broadcasts.find((b) => b.upstream_id === '9001');
  const b9002 = out.broadcasts.find((b) => b.upstream_id === '9002');
  assert.equal(b9001.revisions.at(-1).fields.text, '短正文');
  assert.equal(b9002.revisions.at(-1).fields.text_truncated, true);
  assert.equal(b9002.revisions.at(-1).fields.text, '截断正文...');
  assert.equal(out.stats.rawOnlyCaptures.length, 4);
});
