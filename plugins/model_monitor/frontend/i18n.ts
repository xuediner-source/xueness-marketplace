/** English for the words this plugin adds; everything else is in the workbench's own dictionary. */
import { t as hostT, tf as hostTf, useLocale, type Locale } from '@xueness/host';
import { fitCounts } from '../../_shared/frontend/counts';

const EN: Record<string, string> = {
  '比较请求的型号和接口返回的型号，不会多发模型请求。': 'Compares the model asked for with the one the interface reports. Sends no extra requests.',
  '全部': 'All', '清除搜索': 'Clear search', '每次的时间': 'Each time', '最早': 'Earliest', '最近': 'Latest',
  '谱线由型号名称算出，名称里相同的部分谱线重合，不同的部分会亮出来。': 'The lines are computed from the model names: parts the names share line up, and parts that differ stand out.',
  '返回了多个型号': 'Several models reported', '没有返回型号': 'No model reported', '请求未完成': 'Request did not finish',
};
const FORMATS: Record<string, string> = {
  '{0} 次响应': '{0} responses', '{0} 次': '{0}×', '最近一次 {0}': 'Last {0}',
  '最近 {0} 次响应：{1} 次一致，{2} 次不同，{3} 次未报告': 'Last {0} responses: {1} the same, {2} different, {3} not reported',
};

export type Tr = { t: (text: string) => string; tf: (text: string, values: unknown[]) => string; locale: Locale };
/** Translation for the current interface language; re-renders when it changes. */
export function useTr(): Tr {
  const locale = useLocale();
  return {
    locale,
    t: text => locale === 'en' ? EN[text] ?? hostT(text) : text,
    tf: (text, values) => locale === 'en' && FORMATS[text] ? fitCounts(FORMATS[text]!, values).replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? '')) : hostTf(text, values),
  };
}
