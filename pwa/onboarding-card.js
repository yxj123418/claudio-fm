/** Text-only DOM construction: generated titles/reasons are never HTML. */
export function renderOnboardingPlaylist(playlist) {
  const card=document.createElement('section');card.className='onboarding-playlist';card.setAttribute('aria-label','首份定制歌单');
  const heading=document.createElement('h3');heading.textContent=playlist.playlist_title||playlist.name||'你的首份歌单';
  const context=document.createElement('p');context.className='playlist-context';context.textContent=[playlist.timezone,playlist.weekday,playlist.dayPeriod].filter(Boolean).join(' · ');
  const reason=document.createElement('p');reason.textContent=playlist.playlist_reason||'';card.append(heading,context,reason);
  const list=document.createElement('ol');
  for(const track of playlist.tracks||[]) {
    const item=document.createElement('li'),name=document.createElement('strong'),note=document.createElement('span');
    name.textContent=track.artist+' · '+track.title;note.textContent=track.reason||'';item.append(name,note);list.append(item);
  }
  card.append(list);
  if(playlist.unavailable?.length) {
    const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent=playlist.unavailable.length+' 首暂未取得完整音轨（未入队）';details.append(summary);
    for(const track of playlist.unavailable) {
      const line=document.createElement('p');line.textContent=track.artist+' · '+track.title+' ';
      details.append(line);
    }
    card.append(details);
  }
  return card;
}
