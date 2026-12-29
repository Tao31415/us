import albumsJson from '../data/albums.json';

export interface AlbumPhoto {
  file: string;
  caption?: string;
  alt?: string;
}

export interface AlbumCoverPhoto {
  file: string;
  src: string;
  placeholder: string;
  width: number;
  height: number;
}

export interface Album {
  /** 对应 MEDIA_DIR/photos/<slug> 目录名，也是页面 URL：/albums/<slug>/ */
  slug: string;
  /** 页面上显示的相册名（中文） */
  title: string;
  no?: string;
  date?: string;
  tags?: string[];
  description?: string;
  cover?: string;
  photos: AlbumPhoto[];
}

// albums.json 汇总素材目录和手填信息，允许缺省 no/date/tags/description 等可选字段。
export const albums = albumsJson.albums as Album[];
