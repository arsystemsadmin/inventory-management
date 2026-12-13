import { z } from "zod";

/** A photo of a physical rack or tray, with a box on each item in it. */
export type RackSpot = { item_id: string; x: number; y: number; w: number; h: number };
export type RackPhoto = {
  id: string;
  store_id: string;
  name: string;
  image_path: string;
  back_image_path?: string | null;
  spots: RackSpot[];
  created_by: string | null;
  created_at: string;
};

const frac = z.number().min(0).max(1);
export const rackSpotSchema = z.object({ item_id: z.string().uuid(), x: frac, y: frac, w: frac, h: frac });
export const rackSpotsSchema = z.array(rackSpotSchema).max(80);
export const newRackPhotoSchema = z.object({
  store_id: z.string().uuid(),
  name: z.string().trim().max(60).default(""),
  image_path: z.string().min(1).max(300_000),
  back_image_path: z.string().min(1).max(300_000).optional(),
});
