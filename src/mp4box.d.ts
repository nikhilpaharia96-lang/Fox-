// mp4box ships no type definitions; the Novu scene loader only uses a small, loosely typed part of it.
declare module "mp4box" {
  const MP4Box: any;
  export = MP4Box;
}
