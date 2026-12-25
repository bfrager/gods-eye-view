/**
 * What is inside an AR experience, from the few words and types its provider
 * gives: one kind of content, and a likely subject. The kind is stated by the
 * provider; the subject is only guessed from its words, and shown as a guess.
 */

/** Record types and pin types, as the providers write them, in upper case. */
const KIND_OF_TYPE = {
  MODEL_3D: 'model',
  MODEL3D: 'model',
  '3D': 'model',
  PLACEHOLDER: 'model',
  GLB: 'model',
  GLTF: 'model',
  USDZ: 'model',
  POINT_CLOUD: 'points',
  POINTCLOUD: 'points',
  GAUSSIAN_SPLATS: 'splat',
  SOUND: 'audio',
  AUDIO: 'audio',
  VIDEO: 'video',
  IMAGE: 'image',
  ICON: 'image',
  TEXT: 'text',
  SENSOR_STREAM: 'live',
  GEOPOSE_STREAM: 'live',
  URL: 'web',
};
const KIND_OF_MIME = [
  [/^model\//, 'model'],
  [/^image\//, 'image'],
  [/^audio\//, 'audio'],
  [/^video\//, 'video'],
  [/^text\/html\b/, 'web'],
  [/^text\//, 'text'],
];
const FORMATS = [
  [/gltf|glb/, 'glTF'],
  [/usdz/, 'USDZ'],
  [/\bply\b/, 'PLY'],
  [/\bspz\b/, 'SPZ'],
];

/**
 * The kind of content a provider states, by its record type first, then by
 * its files' media types; null when it says neither in a way known here.
 */
export function contentKind(type, mimes = []) {
  const stated = KIND_OF_TYPE[String(type ?? '').toUpperCase()];
  if (stated) return stated;
  for (const mime of [...mimes, type]) {
    const text = String(mime ?? '').toLowerCase();
    const found = KIND_OF_MIME.find(([pattern]) => pattern.test(text));
    if (found) return found[1];
  }
  return null;
}

/** A 3D file format worth naming, from media or pin types; else null. */
export function contentFormat(types) {
  const text = types.filter(Boolean).join(' ').toLowerCase();
  return FORMATS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

// Whole words, or the start of one where marked *. English first, with the
// commonest German, French, Spanish and Italian words. Words with a second
// everyday meaning (star, light as in weight, bank) are left out or whole.
const SUBJECT_WORDS = {
  plants:
    'tree* forest* flower* plant plants garden* leaf leaves jungle* wald* baum bäume blume* pflanze* garten* arbre* forêt* fleur* jardin* árbol* bosque* flor flores bosco foresta fiore fiori giardino* pollen branch branches mushroom*',
  sealife:
    'whale* fish fishes shark* dolphin* octopus* jellyfish* coral* koi turtle* reef* wal wale fisch* baleine* poisson* requin* ballena* pez peces balena* pesce pesci',
  birds:
    'bird* owl owls eagle* raven* crow crows pigeon* gull gulls parrot* vogel vögel oiseau* pájaro* uccell*',
  animals:
    'animal* dog dogs cat cats horse* bear bears lion* tiger* elephant* wolf wolves fox foxes butterfl* insect* beetle* dinosaur* dragon* zoo hund* katze* pferd* tiere chien* cheval animaux perro* gato* animale animali',
  water:
    'water* tide* sea ocean* river* wave waves flood* lake* wasser* meer fluss flut* eau mer océan* rivière* agua mar río olas acqua mare fiume',
  weather:
    'weather* cloud clouds rain* snow* storm* fog wind winds climate* wetter* wolke* regen* schnee* klima* nuage* pluie neige climat* nube* lluvia nieve clima* nuvol* pioggia',
  space:
    'comet* planet* moon moons galaxy galaxies asteroid* astronaut* rocket* cosmos solar mond weltraum* lune espace luna spazio',
  music:
    'music* orchestra* choir* song songs concert* melod* piano* sound sounds bell bells drum drums guitar* musik* lied lieder musique* chanson* música musica* canción* canzone*',
  light:
    'lantern* light lights lamp lamps neon laser* glow* aurora* licht* laterne* lumière* luz luces luce luci',
  art: 'sculpture* statue* mural* painting* artwork* gallery galleries skulptur* gemälde* kunstwerk* tableau* escultura* mural* scultura* quadro',
  heritage:
    'history historic* heritage ancient* memorial* monument* ruin ruins castle* medieval geschichte* denkmal* schloss burg histoire* château* historia castillo* storia storico* castello',
  buildings:
    'building* architect* tower* bridge* skyscraper* house houses gebäude* turm brücke* bâtiment* pont edificio* torre* puente* edifici ponte',
  games:
    'game* puzzle* quest quests treasure* spiel* jeu jeux juego* gioco giochi',
  food: 'food* market markets restaurant* cafe café* coffee* essen markt mercado* marché* mercato comida cibo',
  transport:
    'train trains tram trams bus buses car cars ship ships boat boats airplane* aircraft bicycle* zug schiff* bateau* tren trenes barco* treno barca',
};
const WHOLE = new Map();
const STARTS = [];
for (const [subject, words] of Object.entries(SUBJECT_WORDS))
  for (const word of words.split(' '))
    if (word.endsWith('*')) STARTS.push([word.slice(0, -1), subject]);
    else if (!WHOLE.has(word)) WHOLE.set(word, subject);

function subjectOf(text) {
  const words = String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  for (const word of words ?? []) {
    const found =
      WHOLE.get(word) ?? STARTS.find(([start]) => word.startsWith(start))?.[1];
    if (found) return found;
  }
  return null;
}

/**
 * The likely subject: the first known word in the first text that has one, so
 * a title outranks keywords, and keywords a long description.
 */
export function likelySubject(texts) {
  for (const text of texts.flat()) {
    const subject = subjectOf(text);
    if (subject) return subject;
  }
  return null;
}
