export const OCCASION_OPTIONS = [
  "Birthday",
  "Love You",
  "Anniversary",
  "Congratulations",
  "Thank You",
  "Diwali",
  "Merry Christmas",
  "New Year",
  "Proposal",
  "Gift",
  "Love Note",
  "Just For You",
  "Custom",
] as const;

export type OccasionOption = (typeof OCCASION_OPTIONS)[number];

export interface PortraitUploadPayload {
  file: File;
  recipientName: string;
  slugPreview: string;
  occasion: OccasionOption | string;
  customReason?: string;
}

export interface EyeGeometry {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  tilt?: number;
  restU?: number;
  restV?: number;
  irisCx?: number;
  irisCy?: number;
  irisRadius?: number;
  upperLid?: number;
  lowerLid?: number;
}

export interface PortraitData {
  cols: number;
  rows: number;
  srcW: number;
  srcH: number;
  ramp: string;
  engineVersion?: number;
  hasEyes?: boolean;
  fgCoverage?: number;
  visionEngine?: "mediapipe" | "opencv" | string;
  faceCenter: [number, number];
  faceBox?: {
    x: number;
    y: number;
    w: number;
    h: number;
  };
  subjectBounds?: [number, number, number, number];
  eyes: {
    left: EyeGeometry;
    right: EyeGeometry;
  };
  /** Packed cell tuple: [col, row, rampIdx, lum, region, hwInt, strand, zone, uOrEdge, vInt] */
  cells: number[][];
}

export interface PortraitRecord {
  slug: string;
  recipientName: string;
  occasion: string;
  customReason?: string | null;
  createdAt: string;
  viewCount: number;
  portraitData: PortraitData;
}
