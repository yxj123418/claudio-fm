import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDecision, guardDecision, parseFastCommand, keepCurrentMusic} from '../server/agent-protocol.js';
import {parseMusicRequest} from '../server/music-intent.js';
import {parseBrainJson} from '../server/deepseek.js';
import {ListeningSession} from '../pwa/listening-feedback.js';
const selection = {query: 'Peace Piece Bill Evans', title: 'Peace Piece', artist: 'Bill Evans'};
test('显式只聊/仅记忆绝不因 play 字段切歌', () => {
  for (const intent of ['chat_only', 'memory_update', 'unknown']) {
    const d = normalizeDecision({intent, say: '陪你聊。', play: [selection], actions: [{type: 'play_now'}]});
    assert.deepEqual(d.play, []); assert.deepEqual(d.actions, []);
  }
});
test('只有明确音乐 action 才可选歌，新协议不做隐式推断', () => {
  assert.equal(normalizeDecision({intent:'mood_curate', say:'好。',play:[selection]}).play.length, 0);
  assert.equal(normalizeDecision({intent:'mood_curate', say:'好。',actions:[{type:'play_after_tts'}],play:[selection]}).play.length, 1);
  assert.equal(normalizeDecision({say:'旧协议兼容。',play:[selection]}).actions[0].type, 'play_after_tts');
});
test('否定换歌与纯聊天硬护栏覆盖模型错误的动作与引介', () => {
  for (const input of ['先别换歌，我就想跟你说说话', '先别切，陪我聊两句', '不要播音乐，先聊天', '我只想聊会儿', '这首挺好，不用换歌']) {
    assert.ok(keepCurrentMusic(input), input);
    const d = guardDecision({intent:'mood_curate', say:'接下来给你换上新歌。', play:[selection], actions:[{type:'play_now'}]}, input);
    assert.deepEqual(d.actions, []); assert.deepEqual(d.play, []); assert.doesNotMatch(d.say, /新歌/);
  }
});
test('严格控制指令不调用模型；相似否定句不误解析', () => {
  for (const input of ['/pause','暂停','继续','/next','/vol 50','音量调到30','安静听歌','恢复播报']) assert.ok(parseFastCommand(input), input);
  for (const input of ['不要暂停','不是下一首','你觉得呢','/vol 101','/vol -1','安静听歌但是换首中文']) assert.equal(parseFastCommand(input), null, input);
  assert.deepEqual(parseFastCommand('/vol 0').payload, {level:0});
});
test('模型不能执行未注册动作、无效音量或冲突传输', () => {
  const d = normalizeDecision({intent:'mixed', say:'好。',actions:[{type:'delete_file'}, {type:'volume',payload:{level:99}}, {type:'pause'}, {type:'resume'}, {type:'set_quiet_mode',payload:{enabled:'false'}}, {type:'remember_taste',payload:{file:'C:/outside',text:'伪造'}}]});
  assert.deepEqual(d.actions, [{type:'pause',payload:{}}, {type:'remember_taste',payload:{}}]);
  assert.deepEqual(guardDecision({intent:'playback_control',say:'好。',actions:[{type:'pause'}]},'不要暂停').actions, []);
});
test('真实歌名走快速搜索，情绪/风格/复合诉求走语义层', () => {
  for (const text of ['来一首适合深夜放空的爵士','我要专注一会儿，请选低人声干扰的音乐，并开启安静模式，不要播报。','播放轻音乐','放安静的音乐','放一首歌，顺便记下我喜欢木吉他']) assert.equal(parseMusicRequest(text), null, text);
  assert.equal(parseMusicRequest('播放夜的钢琴曲五 石进').query, '夜的钢琴曲五 石进');
});
test('解析器保留显式意图、情绪和动作，TTS 不读格式或舞台注释', () => {
  const d = parseBrainJson('```json\n'+JSON.stringify({intent:'mixed',emotion:{valence:'warm',energy:'calm',label:'松弛'},say:'**好**（轻声）🙂，慢慢来。',actions:[{type:'volume',payload:{value:30}}],play:[]})+'\n```');
  assert.equal(d.intent, 'mixed'); assert.equal(d.emotion.label, '松弛'); assert.deepEqual(d.actions[0].payload, {level:0.3});
  assert.equal(d.say, '好，慢慢来。');
});
test('收听时长按实际经过时间累积，暂停/拖动不当成听完', () => {
  const session = new ListeningSession(); session.reset(0); session.sample(1000,true);session.sample(5000,false);
  assert.equal(session.seconds,4);session.sample(15000,false);assert.equal(session.seconds,4);
  assert.ok(session.event('track_skipped_early',{id:'track'},2,100));
  assert.equal(session.event('track_completed',{id:'track'},2,100),null);
  session.sample(15000,true);session.sample(100000,false);
  assert.equal(session.event('track_skipped_early',{id:'track'},2,100),null);
  assert.ok(session.event('track_completed',{id:'track'},2,100));
});
