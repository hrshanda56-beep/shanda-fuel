import { translate } from './locale';

/**
 * Next writes the tab title from each page's metadata, outside our own JSX, so it is translated
 * after it appears. Returns a function that stops watching and puts the English back.
 */
export function translateTitle(): () => void {
  let english = '';
  let chinese = '';
  const apply = () => {
    if (!document.title || document.title === chinese) return;
    english = document.title;
    chinese = translate('zh', english);
    document.title = chinese;
  };
  apply();
  const observer = new MutationObserver(apply);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    if (document.title === chinese) document.title = english;
  };
}
