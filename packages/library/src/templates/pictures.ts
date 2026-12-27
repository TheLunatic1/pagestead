/**
 * The pictures of the built-in templates: file name without `.webp` -> what is on it. They
 * were rendered for these templates, so sites made from them may use them freely. The files
 * are in `apps/editor/public/pictures/`; a new site gets the ones it uses as uploads.
 */
export const PICTURES = {
  agency: "Arches, stairs and a red ball made of painted wood, on yellow",
  blog: "A stack of books with a cup on top, beside a reading lamp",
  board: "A round oak board with a loaf on it",
  bowls: "Five stoneware bowls, stacked",
  bread: "Three loaves on a wooden board",
  candles: "Four beeswax candles, burning",
  daniel: "Portrait of Daniel Reyes",
  dessert: "Panna cotta with berries on a white plate",
  docs: "A small keyboard with white, green and yellow keys",
  front: "The front of the restaurant, with a striped awning and two tables",
  glaze: "Close-up of the green glaze on a stoneware pot",
  jug: "A cream stoneware jug beside two cups",
  juno: "Portrait of Juno Hale",
  laptop: "An open laptop showing charts",
  lemons: "Lemons in a white bowl",
  letter: "A sealed envelope",
  linen: "Folded linen held together by a leather strap",
  maya: "Portrait of Maya Okafor",
  mug: "A cream stoneware mug on a wooden disc",
  museum: "Visitors around a golden sculpture in a white museum hall",
  odell: "Portrait of Odell Marsh",
  phone: "A phone showing a ferry timetable, with a toy ferry behind it",
  portfolio: "A polished bronze knot between drops of amber glass",
  poster: "Two posters with circles and blocks of color, on red",
  priya: "Portrait of Priya Nair",
  restaurant: "Tomatoes and basil on a plate, with brass cutlery",
  rings: "Rings of blue glass and steel turning around a small ball",
  roadmap: "Four blocks in a row, each taller than the last",
  saas: "The week laid out as orange, black and white tiles",
  shelf: "Mugs, bowls and vases on two wooden shelves",
  sketches: "Notes and sketches pinned to a cork board",
  soup: "Tomato soup with basil and cream",
  store: "Vases, a bowl and a cup in clay, cream and green",
  table: "A table laid for two under a brass lamp",
  timeline: "Bars of different lengths on a board, with a red line for today",
  tomas: "Portrait of Tomás Lindqvist",
  wheel: "A clay pot on the potter's wheel",
  wine: "A glass of red and a glass of white wine, with olives and a lemon",
} as const;

export type PictureName = keyof typeof PICTURES;

export const pictureFile = (name: PictureName): string => `${name}.webp`;

/** The pictures a template uses, each once. */
export const picturesOf = (template: { pages: { pictures?: PictureName[] }[] }): PictureName[] => [
  ...new Set(template.pages.flatMap((page) => page.pictures ?? [])),
];
