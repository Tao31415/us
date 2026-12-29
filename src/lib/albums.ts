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

// albums.json 是手写配置；显式标注类型，缺省的可选字段（no/date/tags/description 等）不写也不报错
export const albums = albumsJson.albums as Album[];
