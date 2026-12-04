import {normalizeMetadata} from '../pwa/lyrics-core.js';
const recordingKey=track=>normalizeMetadata(track?.title||'')+'|'+normalizeMetadata(track?.artist||'');
export function uniqueTracks(tracks=[]){
 const ids=new Set(),recordings=new Set();return tracks.filter(track=>{if(!track?.id||!track.title)return false;const key=recordingKey(track);if(ids.has(track.id)||recordings.has(key))return false;ids.add(track.id);recordings.add(key);return true});
}
export function excludePlayed(tracks=[],excluded=[]){const ids=new Set(excluded.map(t=>t?.trackId||t?.id).filter(Boolean)),recordings=new Set(excluded.filter(t=>t?.title).map(recordingKey));return uniqueTracks(tracks).filter(t=>!ids.has(t.id)&&!recordings.has(recordingKey(t)))}
export function discoveryQueries(rotation=0){const queries=['华语 流行','独立 民谣','轻音乐','节奏 布鲁斯','电子 音乐','英文 流行'];const at=Math.abs(rotation)%queries.length;return [...queries.slice(at),...queries.slice(0,at)]}
