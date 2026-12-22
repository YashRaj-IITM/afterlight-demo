// Display catalogue: names are shared with the Rovo action (see forge-app/src/presentation.ts).
// Images are UI-only, bundled locally (no remote loads); see ui/ASSETS.md for their origin.
import type { ArtImage } from './Artwork';
import eveningClouds from './assets/art/evening-clouds.webp';
import coastalFog from './assets/art/coastal-fog.webp';
export { objectInfo, objectTitle, exhibitionName, type ArtKey, type CatalogueEntry } from '../../forge-app/src/presentation';

/** AI-generated fictional demonstration artwork (Gemini). Not historical works; no owner or provenance. */
const IMAGES: Readonly<Record<string, ArtImage>> = {
  'OBJ-SYN-01': {
    src: eveningClouds,
    alt: 'Evening Clouds, a fictional AI-generated watercolour: a dusk sky of soft pink, peach and lavender clouds over still tidal flats, with the sky reflected in shallow water and tufts of marsh grass in the foreground.',
  },
  'OBJ-SYN-02': {
    src: coastalFog,
    alt: 'Coastal Fog, a fictional AI-generated watercolour: a pale tidal channel winding through green and ochre salt-marsh grasses toward a horizon softened by low grey fog.',
  },
};
export const artImage = (id: string): ArtImage | undefined => IMAGES[id];
