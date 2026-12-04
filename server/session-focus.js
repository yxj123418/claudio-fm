// Session-scoped facts; never infer a topic from fixed words in user speech.
export const emptyFocus=()=>({activeTheme:'',requiredConstraints:{queryTerms:[],mustMatchKeywords:[],exclude_artists:[],exclude_titles:[],exclude_genres:[]},styleDirection:'',lastDiscoveredTracks:[],pendingCandidates:null,updatedAt:null});
export function mergeFocus(previous,patch={},reset=false){
 const next=reset?emptyFocus():structuredClone(previous||emptyFocus());
 for(const key of ['activeTheme','styleDirection'])if(typeof patch[key]==='string')next[key]=patch[key].trim().slice(0,300);
 if(patch.requiredConstraints)for(const key of Object.keys(next.requiredConstraints)){
  const values=patch.requiredConstraints[key];if(Array.isArray(values))next.requiredConstraints[key]=[...new Set((patch.replaceConstraints?values:[...next.requiredConstraints[key],...values]).filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim().slice(0,160)))].slice(0,20);
 }
 if(Array.isArray(patch.lastDiscoveredTracks))next.lastDiscoveredTracks=structuredClone(patch.lastDiscoveredTracks.slice(0,40));
 if(Object.hasOwn(patch,'pendingCandidates'))next.pendingCandidates=structuredClone(patch.pendingCandidates);
 next.updatedAt=new Date().toISOString();return next;
}
