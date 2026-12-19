import type { CSSProperties, DetailedHTMLProps, HTMLAttributes } from "react";

export interface AsciiArtElementAttributes
  extends DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> {
  piece?: string;
  look?: string;
  size?: number | string;
  speed?: number | string;
  bg?: string;
  mono?: boolean | "";
  contrast?: number | string;
  still?: boolean | "";
  chars?: string;
  stars?: number | string;
  repo?: string;
  thanks?: string;
  className?: string;
  style?: CSSProperties;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "ascii-art": AsciiArtElementAttributes;
    }
  }
}
