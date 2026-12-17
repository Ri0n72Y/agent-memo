import { useSearchParams } from 'react-router';
import { Picker } from '../../../admin/ui/notes.tsx';
import type { PageProps } from '../../../admin/ui/pages/shared.tsx';

export function noteList(kind:'project'|'requirement') {
  return function NoteList({store,refresh}:PageProps) {
    const [params,setParams]=useSearchParams();
    const query=params.get('q')??'';
    const open=(id:string)=>store.getState().openDetail({type:kind,id});
    return <Picker key={kind+query} kind={kind} refresh={refresh} query={query}
      search={q=>setParams({q})} choose={item=>open(item.id)} create={()=>open('new')}/>;
  };
}
