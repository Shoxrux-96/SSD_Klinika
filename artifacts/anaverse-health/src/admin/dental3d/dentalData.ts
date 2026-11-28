import type {
  ArchType,
  DentitionMode,
  FdiToothId,
  QuadrantNumber,
  SideType,
  ToothClass,
  ToothDimensionsMm,
  ToothPositionIndex,
  ToothRecord,
} from './types';

interface ArchClassSpec {
  toothClass: ToothClass;
  uzShortName: string;
  enBase: string;
  latinBase: string;
  rootCount: number;
  cuspCount: number;
  eruptionAge: string;
  dimensions: ToothDimensionsMm;
  anatomySummary: string;
  rootDescription: string;
}

/**
 * Anatomically calibrated human permanent tooth specifications
 * based on Wheeler's Dental Anatomy average millimeter measurements.
 */
const UPPER_SPECS: Record<ToothPositionIndex, ArchClassSpec> = {
  1: {
    toothClass: 'central_incisor',
    uzShortName: 'Markaziy kesuvchi tish',
    enBase: 'Maxillary Central Incisor',
    latinBase: 'Dens incisivus centralis superior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '7–8 yosh',
    dimensions: { crownWidth: 8.5, crownDepth: 7.0, crownHeight: 10.5, rootLength: 13.0 },
    anatomySummary:
      'Keng kuraksimon toj, silliq qavariq vestibulyar yuza, ichki tomonda botiq lingval chuqurcha va aniq singulumga ega.',
    rootDescription: 'Bitta kuchli konussimon ildiz, uchi yumaloqlashgan va yengil distal og‘ishli.',
  },
  2: {
    toothClass: 'lateral_incisor',
    uzShortName: 'Yon kesuvchi tish',
    enBase: 'Maxillary Lateral Incisor',
    latinBase: 'Dens incisivus lateralis superior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '8–9 yosh',
    dimensions: { crownWidth: 6.5, crownDepth: 6.0, crownHeight: 9.0, rootLength: 13.0 },
    anatomySummary:
      'Markaziy kesuvchidan torroq va qavariqroq toj; disto-insizal burchagi yumshoq yumaloqlangan, lingval chuqurchasi chuqurroq.',
    rootDescription: 'Bitta ingichka, yon tomondan yengil yassilangan va apikal qismida distal qayrilgan ildiz.',
  },
  3: {
    toothClass: 'canine',
    uzShortName: 'Qoziq tish',
    enBase: 'Maxillary Canine',
    latinBase: 'Dens caninus superior',
    rootCount: 1,
    cuspCount: 1,
    eruptionAge: '11–12 yosh',
    dimensions: { crownWidth: 7.5, crownDepth: 8.0, crownHeight: 10.0, rootLength: 17.0 },
    anatomySummary:
      'Beshburchaksimon toj va bitta kuchli o‘tkir do‘mboq, vestibulyar yuzada bo‘ylama qirra va ichki tomonda rivojlangan singulum.',
    rootDescription: 'Tish qatoridagi eng uzun va mustahkam yagona ildiz, keng oval ko‘ndalang kesimli.',
  },
  4: {
    toothClass: 'first_premolar',
    uzShortName: 'Birinchi kichik oziq tish',
    enBase: 'Maxillary First Premolar',
    latinBase: 'Dens premolaris primus superior',
    rootCount: 2,
    cuspCount: 2,
    eruptionAge: '10–11 yosh',
    dimensions: { crownWidth: 7.0, crownDepth: 9.0, crownHeight: 8.5, rootLength: 14.0 },
    anatomySummary:
      'Oltiburchaksimon chaynash yuzasi, aniq lunj va tanglay do‘mboqlari hamda chuqur markaziy fissuraga ega.',
    rootDescription: 'Odatda ikkiga ajralgan (lunj va tanglay) ildiz tizimi, o‘rta uchdan bir qismda bifurkatsiyalanadi.',
  },
  5: {
    toothClass: 'second_premolar',
    uzShortName: 'Ikkinchi kichik oziq tish',
    enBase: 'Maxillary Second Premolar',
    latinBase: 'Dens premolaris secundus superior',
    rootCount: 1,
    cuspCount: 2,
    eruptionAge: '10–12 yosh',
    dimensions: { crownWidth: 7.0, crownDepth: 9.0, crownHeight: 8.5, rootLength: 14.0 },
    anatomySummary:
      'Yumaloqroq oval toj; lunj va tanglay do‘mboqlari balandligi deyarli teng, markaziy egatchasi qisqaroq.',
    rootDescription: 'Bitta yassi-oval konussimon ildiz, yuzasida yengil proksimal egatcha mavjud.',
  },
  6: {
    toothClass: 'first_molar',
    uzShortName: 'Birinchi katta oziq tish',
    enBase: 'Maxillary First Molar',
    latinBase: 'Dens molaris primus superior',
    rootCount: 3,
    cuspCount: 4,
    eruptionAge: '6–7 yosh',
    dimensions: { crownWidth: 10.0, crownDepth: 11.0, crownHeight: 7.5, rootLength: 12.8 },
    anatomySummary:
      'Yuqori jag‘dagi eng yirik toj; rombsimon chaynash yuzasida 4 ta asosiy do‘mboq, qiyshiq qirra va Karabelli do‘mboqchasi.',
    rootDescription: 'Uchta keng tarqalgan ildiz: kuchli tanglay (palatal) hamda meziobukkal va distobukkal ildizlar.',
  },
  7: {
    toothClass: 'second_molar',
    uzShortName: 'Ikkinchi katta oziq tish',
    enBase: 'Maxillary Second Molar',
    latinBase: 'Dens molaris secundus superior',
    rootCount: 3,
    cuspCount: 4,
    eruptionAge: '12–13 yosh',
    dimensions: { crownWidth: 9.0, crownDepth: 11.0, crownHeight: 7.0, rootLength: 11.8 },
    anatomySummary:
      'Birinchi molyardan biroz ixchamroq rombsimon toj; 4 ta do‘mboqli, distopalatal do‘mbog‘i kichikroq.',
    rootDescription: 'Uchta ildiz (tanglay va ikkita lunj), birinchi molyarga nisbatan bir-biriga yaqinroq va distal qiyshaygan.',
  },
  8: {
    toothClass: 'third_molar',
    uzShortName: 'Uchinchi katta oziq tish (Aql tishi)',
    enBase: 'Maxillary Third Molar',
    latinBase: 'Dens molaris tertius superior',
    rootCount: 3,
    cuspCount: 3,
    eruptionAge: '17–21 yosh',
    dimensions: { crownWidth: 8.5, crownDepth: 10.0, crownHeight: 6.5, rootLength: 10.8 },
    anatomySummary:
      'Yuraksimon-yumaloq ixcham toj, do‘mboqlari silliqroq va qo‘shimcha mayda okklyuzion burmalarga ega.',
    rootDescription: 'Uchta qisqaroq, o‘zaro yaqinlashgan yoki qisman qo‘shilgan, distal tomonga qayrilgan ildiz.',
  },
};

const LOWER_SPECS: Record<ToothPositionIndex, ArchClassSpec> = {
  1: {
    toothClass: 'central_incisor',
    uzShortName: 'Markaziy kesuvchi tish',
    enBase: 'Mandibular Central Incisor',
    latinBase: 'Dens incisivus centralis inferior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '6–7 yosh',
    dimensions: { crownWidth: 5.0, crownDepth: 6.0, crownHeight: 9.0, rootLength: 12.5 },
    anatomySummary:
      'Inson tishlari ichida eng tor va nosimmetriyasiz silliq iskana shaklidagi toj; insizal qirrasi tekis va o‘tkir.',
    rootDescription: 'Bitta ingichka, meziodistal yo‘nalishda yassilangan to‘g‘ri ildiz.',
  },
  2: {
    toothClass: 'lateral_incisor',
    uzShortName: 'Yon kesuvchi tish',
    enBase: 'Mandibular Lateral Incisor',
    latinBase: 'Dens incisivus lateralis inferior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '7–8 yosh',
    dimensions: { crownWidth: 5.5, crownDepth: 6.5, crownHeight: 9.5, rootLength: 14.0 },
    anatomySummary:
      'Pastki markaziy kesuvchidan sal kengroq toj; kesuvchi qirrasi yengil distolingval buralgan shaklga ega.',
    rootDescription: 'Bitta uzunroq, yon tomondan yassilangan va uchi yengil distal og‘gan ildiz.',
  },
  3: {
    toothClass: 'canine',
    uzShortName: 'Qoziq tish',
    enBase: 'Mandibular Canine',
    latinBase: 'Dens caninus inferior',
    rootCount: 1,
    cuspCount: 1,
    eruptionAge: '9–10 yosh',
    dimensions: { crownWidth: 7.0, crownDepth: 7.5, crownHeight: 11.0, rootLength: 15.5 },
    anatomySummary:
      'Yuqori qoziq tishga qaraganda torroq va cho‘zinchoq toj; vestibulyar qirrasi kamroq bo‘rtgan, o‘tkir do‘mboqli.',
    rootDescription: 'Bitta baquvvat uzun ildiz, proksimal yuzalarida yengil bo‘ylama botiqlik mavjud.',
  },
  4: {
    toothClass: 'first_premolar',
    uzShortName: 'Birinchi kichik oziq tish',
    enBase: 'Mandibular First Premolar',
    latinBase: 'Dens premolaris primus inferior',
    rootCount: 1,
    cuspCount: 2,
    eruptionAge: '10–12 yosh',
    dimensions: { crownWidth: 7.0, crownDepth: 7.5, crownHeight: 8.5, rootLength: 14.0 },
    anatomySummary:
      'Yumaloq-rombsimon toj; baland va ichkariga og‘gan lunj do‘mbog‘i hamda kichik til (lingval) do‘mbog‘i bilan ajralib turadi.',
    rootDescription: 'Bitta konussimon yumaloq-oval ildiz, apikal qismi yengil distal egilgan.',
  },
  5: {
    toothClass: 'second_premolar',
    uzShortName: 'Ikkinchi kichik oziq tish',
    enBase: 'Mandibular Second Premolar',
    latinBase: 'Dens premolaris secundus inferior',
    rootCount: 1,
    cuspCount: 3,
    eruptionAge: '11–12 yosh',
    dimensions: { crownWidth: 7.0, crownDepth: 8.0, crownHeight: 8.0, rootLength: 14.5 },
    anatomySummary:
      'Yumaloq to‘rtburchak chaynash yuzasi; bitta yirik lunj va ikkita til do‘mbog‘ini ajratuvchi Y-simon fissura.',
    rootDescription: 'Bitta kuchli va keng konussimon ildiz, birinchi premolyardan qalinroq.',
  },
  6: {
    toothClass: 'first_molar',
    uzShortName: 'Birinchi katta oziq tish',
    enBase: 'Mandibular First Molar',
    latinBase: 'Dens molaris primus inferior',
    rootCount: 2,
    cuspCount: 5,
    eruptionAge: '6–7 yosh',
    dimensions: { crownWidth: 11.0, crownDepth: 10.5, crownHeight: 7.5, rootLength: 14.0 },
    anatomySummary:
      'Pastki jag‘ning eng katta tishi; meziodistal keng besh do‘mboqli (3 lunj, 2 til) chaynash yuzasi va chuqur fissuralar.',
    rootDescription: 'Ikkita keng ajralgan baquvvat ildiz (mezial va distal), uchlari yumshoq distal tomonga qayrilgan.',
  },
  7: {
    toothClass: 'second_molar',
    uzShortName: 'Ikkinchi katta oziq tish',
    enBase: 'Mandibular Second Molar',
    latinBase: 'Dens molaris secundus inferior',
    rootCount: 2,
    cuspCount: 4,
    eruptionAge: '11–13 yosh',
    dimensions: { crownWidth: 10.5, crownDepth: 10.0, crownHeight: 7.0, rootLength: 13.0 },
    anatomySummary:
      'To‘rtburchak simmetrik chaynash yuzasi; 4 ta aniq do‘mboq va xochsimon (+) markaziy fissura tizimi.',
    rootDescription: 'Ikkita (mezial va distal) ildiz, birinchi molyarga nisbatan parallelroq va yaqinroq joylashgan.',
  },
  8: {
    toothClass: 'third_molar',
    uzShortName: 'Uchinchi katta oziq tish (Aql tishi)',
    enBase: 'Mandibular Third Molar',
    latinBase: 'Dens molaris tertius inferior',
    rootCount: 2,
    cuspCount: 4,
    eruptionAge: '17–21 yosh',
    dimensions: { crownWidth: 10.0, crownDepth: 9.5, crownHeight: 6.8, rootLength: 11.0 },
    anatomySummary:
      'Yumaloq-bo‘rtma shakldagi ixcham 4 do‘mboqli toj, yumshoq do‘mboq cho‘qqilari va burmali chaynash yuzasi.',
    rootDescription: 'Ikkita qisqaroq, o‘zaro yaqinlashgan va kuchli distal tomonga qiyshaygan ildiz.',
  },
};

type PrimaryPositionIndex = 1 | 2 | 3 | 4 | 5;

/**
 * Anatomically calibrated human primary (deciduous / milk) tooth specifications
 * based on Wheeler's Pediatric Dental Anatomy average millimeter measurements.
 * Children have 20 primary teeth (5 per quadrant: central incisor, lateral incisor,
 * canine, first primary molar, second primary molar — no premolars or 3rd molars).
 */
const CHILD_UPPER_SPECS: Record<PrimaryPositionIndex, ArchClassSpec> = {
  1: {
    toothClass: 'central_incisor',
    uzShortName: 'Markaziy kesuvchi sut tishi',
    enBase: 'Primary Maxillary Central Incisor',
    latinBase: 'Dens incisivus centralis deciduus superior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '8–12 oy',
    dimensions: { crownWidth: 6.5, crownDepth: 5.0, crownHeight: 6.0, rootLength: 10.0 },
    anatomySummary:
      'Kengligi balandligidan kattaroq bo‘lgan sut-oq toj, bo‘yin qismida aniq emal bo‘rtmasi va silliq kesuvchi qirra.',
    rootDescription: 'Bitta tekis konussimon, apikal qismi yengil labiolingval bukilgan ildiz.',
  },
  2: {
    toothClass: 'lateral_incisor',
    uzShortName: 'Yon kesuvchi sut tishi',
    enBase: 'Primary Maxillary Lateral Incisor',
    latinBase: 'Dens incisivus lateralis deciduus superior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '9–13 oy',
    dimensions: { crownWidth: 5.1, crownDepth: 4.0, crownHeight: 5.6, rootLength: 11.4 },
    anatomySummary:
      'Markaziy sut kesuvchisidan torroq, yumaloqlangan disto-insizal burchakli nozik sut-oq toj.',
    rootDescription: 'Bitta ingichka, tojga nisbatan uzunroq va apikal uchi yumaloq ildiz.',
  },
  3: {
    toothClass: 'canine',
    uzShortName: 'Qoziq sut tishi',
    enBase: 'Primary Maxillary Canine',
    latinBase: 'Dens caninus deciduus superior',
    rootCount: 1,
    cuspCount: 1,
    eruptionAge: '16–22 oy',
    dimensions: { crownWidth: 7.0, crownDepth: 7.0, crownHeight: 6.5, rootLength: 13.5 },
    anatomySummary:
      'O‘tkirroq uchli rombsimon toj, bo‘yin sohasida toraygan va aniq bo‘rtma qirrali sut qoziq tishi.',
    rootDescription: 'Sut tishlari orasidagi eng uzun, baquvvat yakka konussimon ildiz.',
  },
  4: {
    toothClass: 'first_molar',
    uzShortName: 'Birinchi sut oziq tishi',
    enBase: 'Primary Maxillary First Molar',
    latinBase: 'Dens molaris primus deciduus superior',
    rootCount: 3,
    cuspCount: 4,
    eruptionAge: '13–19 oy',
    dimensions: { crownWidth: 7.3, crownDepth: 8.5, crownHeight: 5.1, rootLength: 10.0 },
    anatomySummary:
      'Yuqori birinchi sut oziq tishi: bukkal-mezial bo‘yin bo‘rtmasi kuchli rivojlangan, 4 do‘mboqli ixcham chaynash yuzasi.',
    rootDescription: 'Uchta ingichka va keng yoyilgan ildiz (doimiy tish kurtagi uchun bo‘shliq hosil qiladi).',
  },
  5: {
    toothClass: 'second_molar',
    uzShortName: 'Ikkinchi sut oziq tishi',
    enBase: 'Primary Maxillary Second Molar',
    latinBase: 'Dens molaris secundus deciduus superior',
    rootCount: 3,
    cuspCount: 4,
    eruptionAge: '25–33 oy',
    dimensions: { crownWidth: 8.2, crownDepth: 10.0, crownHeight: 5.7, rootLength: 11.7 },
    anatomySummary:
      'Doimiy birinchi molyarga o‘xshash 4 do‘mboqli va qiyshiq qirrali keng chaynash yuzasi, sut-oq emal.',
    rootDescription: 'Uchta keng tarqalgan ingichka ildiz (mezio-bukkal, disto-bukkal va eng uzun tanglay ildizi).',
  },
};

const CHILD_LOWER_SPECS: Record<PrimaryPositionIndex, ArchClassSpec> = {
  1: {
    toothClass: 'central_incisor',
    uzShortName: 'Markaziy kesuvchi sut tishi',
    enBase: 'Primary Mandibular Central Incisor',
    latinBase: 'Dens incisivus centralis deciduus inferior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '6–10 oy',
    dimensions: { crownWidth: 4.2, crownDepth: 4.0, crownHeight: 5.0, rootLength: 9.0 },
    anatomySummary:
      'Bolalarda birinchi bo‘lib chiqadigan eng kichik va simmetrik iskana shaklidagi sut kesuvchi tish.',
    rootDescription: 'Bitta tekis, yon tomondan yassilangan nozik ildiz.',
  },
  2: {
    toothClass: 'lateral_incisor',
    uzShortName: 'Yon kesuvchi sut tishi',
    enBase: 'Primary Mandibular Lateral Incisor',
    latinBase: 'Dens incisivus lateralis deciduus inferior',
    rootCount: 1,
    cuspCount: 0,
    eruptionAge: '10–16 oy',
    dimensions: { crownWidth: 4.1, crownDepth: 4.0, crownHeight: 5.2, rootLength: 10.0 },
    anatomySummary:
      'Markaziy pastki sut kesuvchidan biroz balandroq, disto-insizal burchagi yumshoq yumaloqlangan toj.',
    rootDescription: 'Bitta ingichka va uchi yengil distal egilgan ildiz.',
  },
  3: {
    toothClass: 'canine',
    uzShortName: 'Qoziq sut tishi',
    enBase: 'Primary Mandibular Canine',
    latinBase: 'Dens caninus deciduus inferior',
    rootCount: 1,
    cuspCount: 1,
    eruptionAge: '17–23 oy',
    dimensions: { crownWidth: 5.0, crownDepth: 4.8, crownHeight: 6.0, rootLength: 11.5 },
    anatomySummary:
      'Yuqori sut qoziq tishidan ingichkaroq va torroq, bitta markaziy uchli sut qoziq tishi.',
    rootDescription: 'Bitta uzun, nozik va yengil labiolingval yassilangan ildiz.',
  },
  4: {
    toothClass: 'first_molar',
    uzShortName: 'Birinchi sut oziq tishi',
    enBase: 'Primary Mandibular First Molar',
    latinBase: 'Dens molaris primus deciduus inferior',
    rootCount: 2,
    cuspCount: 4,
    eruptionAge: '14–18 oy',
    dimensions: { crownWidth: 7.7, crownDepth: 7.0, crownHeight: 6.0, rootLength: 9.8 },
    anatomySummary:
      'O‘ziga xos mezio-distal cho‘zilgan 4 do‘mboqli toj va aniq mezio-bukkal bo‘yin bo‘rtmasi.',
    rootDescription: 'Ikkita keng yoyilgan, bukko-lingval yassilangan mezial va distal ildizlar.',
  },
  5: {
    toothClass: 'second_molar',
    uzShortName: 'Ikkinchi sut oziq tishi',
    enBase: 'Primary Mandibular Second Molar',
    latinBase: 'Dens molaris secundus deciduus inferior',
    rootCount: 2,
    cuspCount: 5,
    eruptionAge: '23–31 oy',
    dimensions: { crownWidth: 9.9, crownDepth: 8.7, crownHeight: 5.5, rootLength: 11.3 },
    anatomySummary:
      'Besh do‘mboqli (3 bukkal va 2 lingval) yirik chaynash yuzasiga ega asosiy bolalar oziq tishi.',
    rootDescription: 'Ikkita uzun, keng tarqalgan va doimiy premolyar kurtagini o‘rab turuvchi ildiz.',
  },
};

const QUADRANT_META: Record<
  QuadrantNumber,
  {
    dentition: DentitionMode;
    arch: ArchType;
    side: SideType;
    uzQuadrant: string;
    uzPrefix: string;
    enPrefix: string;
  }
> = {
  1: {
    dentition: 'adult',
    arch: 'upper',
    side: 'right',
    uzQuadrant: 'Yuqori o‘ng kvadrant (Q1)',
    uzPrefix: 'Yuqori o‘ng',
    enPrefix: 'Upper Right',
  },
  2: {
    dentition: 'adult',
    arch: 'upper',
    side: 'left',
    uzQuadrant: 'Yuqori chap kvadrant (Q2)',
    uzPrefix: 'Yuqori chap',
    enPrefix: 'Upper Left',
  },
  3: {
    dentition: 'adult',
    arch: 'lower',
    side: 'left',
    uzQuadrant: 'Pastki chap kvadrant (Q3)',
    uzPrefix: 'Pastki chap',
    enPrefix: 'Lower Left',
  },
  4: {
    dentition: 'adult',
    arch: 'lower',
    side: 'right',
    uzQuadrant: 'Pastki o‘ng kvadrant (Q4)',
    uzPrefix: 'Pastki o‘ng',
    enPrefix: 'Lower Right',
  },
  5: {
    dentition: 'child',
    arch: 'upper',
    side: 'right',
    uzQuadrant: 'Yuqori o‘ng sut kvadranti (Q5)',
    uzPrefix: 'Yuqori o‘ng',
    enPrefix: 'Upper Right',
  },
  6: {
    dentition: 'child',
    arch: 'upper',
    side: 'left',
    uzQuadrant: 'Yuqori chap sut kvadranti (Q6)',
    uzPrefix: 'Yuqori chap',
    enPrefix: 'Upper Left',
  },
  7: {
    dentition: 'child',
    arch: 'lower',
    side: 'left',
    uzQuadrant: 'Pastki chap sut kvadranti (Q7)',
    uzPrefix: 'Pastki chap',
    enPrefix: 'Lower Left',
  },
  8: {
    dentition: 'child',
    arch: 'lower',
    side: 'right',
    uzQuadrant: 'Pastki o‘ng sut kvadranti (Q8)',
    uzPrefix: 'Pastki o‘ng',
    enPrefix: 'Lower Right',
  },
};

function buildAdultTeeth(): ToothRecord[] {
  const list: ToothRecord[] = [];
  const quadrants: QuadrantNumber[] = [1, 2, 3, 4];
  const positions: ToothPositionIndex[] = [1, 2, 3, 4, 5, 6, 7, 8];

  for (const q of quadrants) {
    const qMeta = QUADRANT_META[q];
    const specTable = qMeta.arch === 'upper' ? UPPER_SPECS : LOWER_SPECS;

    for (const pos of positions) {
      const spec = specTable[pos];
      const fdi = (q * 10 + pos) as FdiToothId;
      const lowerShort = spec.uzShortName.charAt(0).toLowerCase() + spec.uzShortName.slice(1);

      list.push({
        fdi,
        dentition: 'adult',
        quadrant: q,
        positionIndex: pos,
        arch: qMeta.arch,
        side: qMeta.side,
        toothClass: spec.toothClass,
        uzFullName: `${qMeta.uzPrefix} ${lowerShort}`,
        uzShortName: spec.uzShortName,
        uzQuadrant: qMeta.uzQuadrant,
        enName: `${qMeta.enPrefix} ${spec.enBase}`,
        latinName: spec.latinBase,
        rootCount: spec.rootCount,
        cuspCount: spec.cuspCount,
        eruptionAge: spec.eruptionAge,
        dimensions: { ...spec.dimensions },
        anatomySummary: spec.anatomySummary,
        rootDescription: spec.rootDescription,
      });
    }
  }

  return list;
}

function buildChildTeeth(): ToothRecord[] {
  const list: ToothRecord[] = [];
  const quadrants: QuadrantNumber[] = [5, 6, 7, 8];
  const positions: PrimaryPositionIndex[] = [1, 2, 3, 4, 5];

  for (const q of quadrants) {
    const qMeta = QUADRANT_META[q];
    const specTable = qMeta.arch === 'upper' ? CHILD_UPPER_SPECS : CHILD_LOWER_SPECS;

    for (const pos of positions) {
      const spec = specTable[pos];
      const fdi = (q * 10 + pos) as FdiToothId;
      const lowerShort = spec.uzShortName.charAt(0).toLowerCase() + spec.uzShortName.slice(1);

      list.push({
        fdi,
        dentition: 'child',
        quadrant: q,
        positionIndex: pos,
        arch: qMeta.arch,
        side: qMeta.side,
        toothClass: spec.toothClass,
        uzFullName: `${qMeta.uzPrefix} ${lowerShort}`,
        uzShortName: spec.uzShortName,
        uzQuadrant: qMeta.uzQuadrant,
        enName: `${qMeta.enPrefix} ${spec.enBase}`,
        latinName: spec.latinBase,
        rootCount: spec.rootCount,
        cuspCount: spec.cuspCount,
        eruptionAge: spec.eruptionAge,
        dimensions: { ...spec.dimensions },
        anatomySummary: spec.anatomySummary,
        rootDescription: spec.rootDescription,
      });
    }
  }

  return list;
}

/** 32 permanent adult teeth (FDI 11-18, 21-28, 31-38, 41-48) */
export const ALL_TEETH: readonly ToothRecord[] = buildAdultTeeth();

/** 20 primary deciduous child teeth (FDI 51-55, 61-65, 71-75, 81-85) */
export const CHILD_TEETH: readonly ToothRecord[] = buildChildTeeth();

/** Combined registry of all 52 teeth (32 adult + 20 primary child teeth) */
export const ALL_DENTAL_TEETH: readonly ToothRecord[] = [...ALL_TEETH, ...CHILD_TEETH];

export const TEETH_BY_FDI: Record<FdiToothId, ToothRecord> = ALL_DENTAL_TEETH.reduce(
  (acc, tooth) => {
    acc[tooth.fdi] = tooth;
    return acc;
  },
  {} as Record<FdiToothId, ToothRecord>,
);

/** Adult chart display ordering matching clinical view (patient's right on viewer's left) */
export const UPPER_RIGHT_FDI: readonly FdiToothId[] = [18, 17, 16, 15, 14, 13, 12, 11];
export const UPPER_LEFT_FDI: readonly FdiToothId[] = [21, 22, 23, 24, 25, 26, 27, 28];
export const LOWER_RIGHT_FDI: readonly FdiToothId[] = [48, 47, 46, 45, 44, 43, 42, 41];
export const LOWER_LEFT_FDI: readonly FdiToothId[] = [31, 32, 33, 34, 35, 36, 37, 38];

/** Pediatric primary chart display ordering (20 milk teeth: Q5|Q6 over Q8|Q7) */
export const CHILD_UPPER_RIGHT_FDI: readonly FdiToothId[] = [55, 54, 53, 52, 51];
export const CHILD_UPPER_LEFT_FDI: readonly FdiToothId[] = [61, 62, 63, 64, 65];
export const CHILD_LOWER_RIGHT_FDI: readonly FdiToothId[] = [85, 84, 83, 82, 81];
export const CHILD_LOWER_LEFT_FDI: readonly FdiToothId[] = [71, 72, 73, 74, 75];

export function getToothByFdi(fdi: FdiToothId): ToothRecord {
  return TEETH_BY_FDI[fdi];
}

export function getTeethByDentition(dentition: DentitionMode): readonly ToothRecord[] {
  return dentition === 'child' ? CHILD_TEETH : ALL_TEETH;
}

export function getTeethByArch(arch: ArchType, dentition: DentitionMode = 'adult'): ToothRecord[] {
  return getTeethByDentition(dentition).filter((t) => t.arch === arch);
}
