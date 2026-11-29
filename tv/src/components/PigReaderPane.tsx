'use client';

import { useEffect, useRef, useState } from 'react';

export default function PigReaderPane({ active }: { active: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [readingBook, setReadingBook] = useState(false);

  useEffect(() => {
    const header = document.querySelector<HTMLElement>('header.pig-shell');
    if (!header) return;
    const measure = () => frame.current?.style.setProperty('--header-height', header.offsetHeight + 'px');
    measure();
    const size = new ResizeObserver(measure);
    size.observe(header);
    const onMessage = (event: MessageEvent) => {
      if (event.origin === location.origin && event.source === frame.current?.contentWindow &&
          event.data?.type === 'pig-reader-book' && typeof event.data.open === 'boolean') {
        setReadingBook(event.data.open);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      size.disconnect();
      window.removeEventListener('message', onMessage);
    };
  }, []);

  return <div hidden={!active} className='pig-reader-pane'>
    <iframe ref={frame} title='小猪阅读' src='/read/index.html?embedded=1' data-book={readingBook} />
  </div>;
}
