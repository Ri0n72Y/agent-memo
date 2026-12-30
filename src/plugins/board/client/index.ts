import {definePage} from '../../../admin/ui/page-plugin.ts';
import {BoardPage} from './page.tsx';
import css from './board.css?inline';
export default definePage('/board',BoardPage,css);
