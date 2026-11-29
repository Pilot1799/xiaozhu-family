import Link from 'next/link';

export default function PigVideoSearch({query='',showCategories=false}:{query?:string;showCategories?:boolean}) {
  return <>
    <div className='library-heading service-search'>
      <form role='search' aria-label='影视搜索' action='/search'>
        <input key={query} defaultValue={query} aria-label='搜索影视片名' name='q' placeholder='搜索电影、电视剧、综艺、短剧…' />
        <button type='submit'>搜索</button>
      </form>
    </div>
    <p className='service-search-note'>如遇卡顿，请关闭代理</p>
    {showCategories && (
      <nav className='pig-category-nav category-cards' aria-label='内容分类'>
        <Link prefetch={false} href='/browse?board=movie-hot'>电影</Link>
        <Link prefetch={false} href='/browse?board=tv-hot'>电视剧</Link>
        <Link prefetch={false} href='/browse?board=show'>综艺</Link>
        <Link prefetch={false} href='/short-drama'>短剧</Link>
      </nav>
    )}
  </>;
}
