import {normalizeMetadata} from '../pwa/lyrics-core.js';
const broad=/^(?:lo[ -]?fi|acoustic|jazz|ambient|chill|classical|piano|relax|electronic|rock|pop|focus|sleep|安静|爵士|钢琴|轻音乐|古典|助眠|放松|纯音乐)(?:\s+music)?$/i;
export function matchesRequestedTrack(track, {query='',title='',artist=''}={}) {
  const actualTitle=normalizeMetadata(track.title),actualArtist=normalizeMetadata(track.artist);
  if(title && actualTitle!==normalizeMetadata(title))return false;
  if(artist && actualArtist!==normalizeMetadata(artist))return false;
  if(title||artist||broad.test(query.trim()))return true;
  const compact=normalizeMetadata(query).replace(/\s/g,'');
  const a=actualArtist.replace(/\s/g,''),t=actualTitle.replace(/\s/g,'');
  if(compact===a+'的'+t||compact===t+'的'+a)return true;
  const tokens=normalizeMetadata(query).split(' ').filter(Boolean);
  const words=(' '+actualTitle+' '+actualArtist+' ');
  return tokens.length>0&&tokens.every(token=>words.includes(' '+token+' '));
}

// Catalogue discovery accepts a credited collaborator, never a cover-name substring.
// Keep the strict recording matcher above unchanged for exact song requests.
export function matchesMusicConstraints(track, {exclude_artists=[],exclude_titles=[],exclude_genres=[]}={}) {
  const genres=[track?.style,track?.genre,...(Array.isArray(track?.genres)?track.genres:[])].filter(Boolean).map(normalizeMetadata);
  if(exclude_genres.some(genre=>genres.includes(normalizeMetadata(genre))))return false;
  return !exclude_artists.some(artist=>matchesArtist(track,artist)) && !exclude_titles.some(title=>normalizeMetadata(title)===normalizeMetadata(track?.title||''));
}
export function matchesArtist(track, artist='') {
  const expected=normalizeMetadata(artist);
  if (!expected) return true;
  if (normalizeMetadata(track?.artist||'')===expected) return true;
  const names=Array.isArray(track?.artistNames) ? track.artistNames : String(track?.artist||'').split(/\s+(?:\/|&|feat\.?|ft\.?)\s+|[、；;]/i);
  return names.some(name=>normalizeMetadata(name)===expected);
}
