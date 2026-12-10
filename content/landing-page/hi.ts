import { LANDING_FACTS } from "./facts";
import type { LandingCopy } from "./types";

/**
 * LANDING-1 Hindi copy — LANDING_V1_SPEC.md §5 with the owner's amendments of 2026-11-21 (the same keys as en.ts;
 * TypeScript enforces the shape). Mixed Hindi-English words are as approved in the spec.
 */
export const LANDING_HI: LandingCopy = {
  lang: "hi",
  meta: {
    // OG-IMAGE-1 (owner, 2026-12-10): मुफ़्त stays, no mock-test wording (same meaning as the English meta)
    title: "Courage Library — सरकारी परीक्षाओं की मुफ़्त तैयारी",
    // no Hindi-content claim here (owner round 3; metadata is static)
    description: "सरकारी परीक्षाओं की मुफ़्त तैयारी: lessons, practice और Mistake Vault, जो हर गलत जवाब को revision में बदल देता है।",
  },
  skip: "मुख्य सामग्री पर जाएँ",
  nav: { exams: "परीक्षाएँ", currentAffairs: "करेंट अफेयर्स", mockTests: "मॉक टेस्ट", label: "मुख्य" },
  langSwitch: { label: "भाषा", en: "EN", hi: "हिंदी" },
  signIn: "साइन इन",
  startFree: "मुफ़्त शुरू करें",
  dashboard: "डैशबोर्ड पर जाएँ",
  menu: { open: "मेन्यू" },
  hero: {
    badge: "हर aspirant के लिए मुफ़्त · हिंदी और English",
    h1Strong: "अपने कमज़ोर टॉपिक पहचानें।",
    h1Mid: " उन्हें सुधारें। ",
    h1Grey: "अगले attempt में बेहतर स्कोर करें।",
    sub: "सरकारी परीक्षाओं के लिए मुफ़्त lessons, practice और mock tests, हिंदी और English में। हर attempt के बाद देखें कि किन टॉपिक में नंबर कटे, और आगे क्या करना है।",
    explore: "परीक्षाएँ देखें",
    tryCta: "एक सवाल आज़माएँ",
    example: {
      label: "उदाहरण",
      title: "Result",
      sub: "Sample mock",
      score: "82.5",
      outOf: "/ 200",
      delta: "पिछले mock से +11",
      weakTitle: "आपके कमज़ोर टॉपिक",
      weak: [
        { name: "Number System", detail: "8 में 2 सही", pct: 25 },
        { name: "Average", detail: "4 में 1 सही", pct: 25 },
        { name: "Syllogism", detail: "5 में 2 सही", pct: 40 },
      ],
      q: "Q 52 · Number System",
      wrongOpt: "B · 26",
      rightOpt: "C · 28",
      yourAnswer: "आपका जवाब",
      correct: "सही",
      learn: "पढ़ें: Number System",
      roleKicker: "आपका लक्ष्य",
      roleTitle: "वह पद जिसकी आप तैयारी कर रहे हैं",
      floatTitle: "गलतियाँ सेव",
      floatText: "Mistake Vault में revise करें",
    },
  },
  numbers: { label: "Courage Library आँकड़ों में", questions: "practice सवाल", fullMocks: "पूरे mocks", free: "₹0", freeLabel: "शुरू करने के लिए" },
  tryQ: {
    tag: "Sign-up की ज़रूरत नहीं",
    h2: "एक सवाल आज़माएँ।",
    h2b: "देखें हम कैसे पढ़ाते हैं।",
    text: "SSC CGL का एक असली सवाल हल करें। सही जवाब, साफ़ explanation और उसका टॉपिक तुरंत दिखेगा — वही जो हर mock के बाद मिलता है। (सवाल अभी English में है।)",
    exam: "SSC CGL",
    subjects: { "quantitative-aptitude": "Quant", reasoning: "Reasoning", "general-intelligence-reasoning": "Reasoning", english: "English", "english-language": "English", "general-awareness": "GA", "general-studies": "GA" },
    optionsLabel: "एक जवाब चुनें",
    correct: "सही",
    yourAnswer: "आपका जवाब",
    right: "सही जवाब।",
    wrong: "सही नहीं।",
    explanation: "Explanation",
    learn: "पढ़ें",
    next: "अगला सवाल",
  },
  liveExams: {
    one: "{LIVE_EXAMS} अभी उपलब्ध है। बाकी परीक्षाएँ आगे आ रही हैं, हर official syllabus के हिसाब से धीरे-धीरे।",
    many: "{LIVE_EXAMS} अभी उपलब्ध हैं। बाकी परीक्षाएँ आगे आ रही हैं, हर official syllabus के हिसाब से धीरे-धीरे।",
    none: "परीक्षाएँ धीरे-धीरे जोड़ी जा रही हैं, शुरुआत SSC से।",
    and: "और",
  },
  hindiPending: {
    badge: "हर aspirant के लिए मुफ़्त",
    sub: "सरकारी परीक्षाओं के लिए मुफ़्त lessons, practice और mock tests। हर attempt के बाद देखें कि किन टॉपिक में नंबर कटे, और आगे क्या करना है।",
    faq: { q: "क्या यह हिंदी में उपलब्ध है?", a: "यह वेबसाइट आज से हिंदी में उपलब्ध है; ऊपर दिए हिंदी बटन से बदलें। हिंदी lessons और सवाल जोड़े जा रहे हैं।" },
    promise: { title: "हिंदी जल्द आ रही है", text: "वेबसाइट आज हिंदी में है। हिंदी lessons और सवाल जोड़े जा रहे हैं।" },
  },
  // OG-IMAGE-1 (owner, 2026-12-10): मॉक / mock tests वाली पंक्ति तभी, जब public mock count > 0 हो
  noMocks: {
    sub: "सरकारी परीक्षाओं के लिए मुफ़्त lessons, practice और Mistake Vault, हिंदी और English में। हर attempt के बाद देखें कि किन टॉपिक में नंबर कटे, और आगे क्या करना है।",
    hindiPendingSub: "सरकारी परीक्षाओं के लिए मुफ़्त lessons, practice और Mistake Vault। हर attempt के बाद देखें कि किन टॉपिक में नंबर कटे, और आगे क्या करना है।",
  },
  currentAffairsPending: {
    planItem: "रोज़ करेंट अफेयर्स",
    faq: { q: "क्या यह सच में मुफ़्त है?", a: "हाँ। Lessons, रोज़ की practice, रोज़ के मुफ़्त mocks और कमज़ोर टॉपिक के साथ आपका result मुफ़्त हैं। Pro वैकल्पिक है।" },
  },
  mocksPending: { planItem: "Exam pattern में मुफ़्त mock tests" },
  exams: {
    h2: "अपनी परीक्षा",
    h2b: "चुनें",
    lead: "जिस परीक्षा की तैयारी कर रहे हैं, वहीं से शुरू करें। बाकी परीक्षाएँ हर official syllabus से जोड़ी जा रही हैं।",
    allName: "सभी परीक्षाएँ",
    allText: "पूरी सूची देखें →",
    comingSoon: "जल्द आ रहा है",
    liveSuffix: "उपलब्ध",
    moreComing: "और जल्द",
    live: "लाइव",
    lessons: "lessons",
    fullMocks: "पूरे mocks",
    start: "{EXAM} मुफ़्त शुरू करें",
    comingNext: "आगे आ रहे हैं",
    tagsLabel: "Syllabus, lessons और exam guides",
    tags: { syllabus: "Syllabus", pattern: "Exam pattern", cutoffs: "पिछले cut-offs" },
  },
  pain: {
    h2: "नंबर कम आ रहे हैं",
    h2b: "और वजह नहीं पता?",
    lead: "ज़्यादातर aspirants मेहनत करते हैं। कमी बस यह जानने की है कि ठीक-ठीक क्या सुधारना है।",
    items: [
      {
        quote: "“बार-बार वही गलतियाँ हो जाती हैं।”",
        answer: "हर गलत जवाब revision के लिए सेव होता है, explanation के साथ, और जहाँ उपलब्ध हो वहाँ उस टॉपिक के lesson का link भी।",
        snippet: { title: "Mistake Vault", text: "Explanation और टॉपिक के साथ सेव" },
      },
      {
        quote: "“समझ नहीं आता कौन-सा टॉपिक कमज़ोर है।”",
        answer: "हर mock आपका स्कोर section के हिसाब से दिखाता है और उन टॉपिक के नाम बताता है जहाँ आपके नंबर बार-बार कटते हैं।",
        snippet: { title: "कमज़ोर टॉपिक", text: "Average" },
      },
      {
        quote: "“इतनी पढ़ाई के बाद भी नंबर नहीं बढ़ते।”",
        answer: "हर attempt के बाद एक छोटी सूची मिलती है: आगे क्या पढ़ना है और क्या practice करनी है। बस उतना ही।",
        snippet: { title: "आपके अगले कदम", text: "टॉपिक पढ़ें · Practice करें · गलतियाँ revise करें" },
      },
    ],
  },
  how: {
    h2: "आप कैसे तैयारी करते हैं",
    h2b: "Courage Library के साथ",
    lead: "छह कदम, जिन्हें आप तब तक दोहराते हैं जब तक हर टॉपिक मज़बूत न हो जाए।",
    again: "फिर से कदम 1 पर",
    steps: [
      { title: "पढ़ें", text: "हर टॉपिक के साफ़, आसान पाठ" },
      { title: "अभ्यास", text: "टॉपिक-वार प्रश्न, पूरे हल के साथ" },
      { title: "मॉक", text: "असली परीक्षा पैटर्न में पूरे टेस्ट" },
      { title: "कमज़ोर टॉपिक", text: "देखें कि अंक कहाँ कटे" },
      { title: "सुधारें", text: "पाठ दोबारा पढ़ें, फिर से अभ्यास करें" },
      { title: "आगे बढ़ें", text: "हर प्रयास में अपना स्कोर देखें" },
    ],
  },
  plans: {
    h2: "मुफ़्त शुरू करें।",
    h2b: "मुफ़्त ही रहेगा।",
    lead: "शुरुआत के लिए जो कुछ चाहिए, सब मुफ़्त है। Pro वैकल्पिक है, जब आपको ज़्यादा चाहिए।",
    free: {
      title: "Free.",
      titleB: "सच में।",
      tag: "सबके लिए",
      sub: "कोई कार्ड नहीं चाहिए। Sign up करें और शुरू करें।",
      list: ["हर उपलब्ध परीक्षा के टॉपिक-वार lessons", "रोज़ के practice सवाल, हल के साथ", "रोज़ करेंट अफेयर्स", "Exam pattern में मुफ़्त mock tests", "Section-wise result, कमज़ोर टॉपिक के साथ"],
    },
    pro: {
      title: "Pro",
      tag: "वैकल्पिक",
      soonTag: "Pro · जल्द आ रहा है",
      sub: "पूरी mock series, गहरा analysis और गलतियों की drills।",
      list: ["पूरी mock test series", "हर attempt का गहरा analysis", "गलतियों की drills और revision"],
      note: "Free features हमेशा free रहेंगे।",
    },
  },
  library: {
    eyebrow: "पीछे एक असली लाइब्रेरी",
    h2: "एक असली स्टडी लाइब्रेरी में बना,",
    h2b: "कानपुर में।",
    text: `${LANDING_FACTS.founded.hi} से Courage Library aspirants को तैयारी के लिए एक शांत जगह दे रही है। यह platform वही focus online लाता है, खुद से पढ़ने वाले students के लिए।`,
    photosLabel: "लाइब्रेरी की फ़ोटो",
  },
  promises: {
    h2: "आपसे हमारे वादे",
    lead: "हम क्या कभी नहीं करेंगे, और क्या हमेशा करेंगे।",
    items: [
      { title: "कोई नकली टॉपर नहीं", text: "हम कभी बनावटी selection numbers या नकली results नहीं दिखाते।" },
      { title: "जाँचे हुए जवाब", text: "हर सवाल पर “Report a problem” बटन है, और आप जो बताते हैं, हम ठीक करते हैं।" },
      { title: "साफ़ refund policy", text: "पैसे देने से पहले, आसान शब्दों में लिखे साफ़ नियम।" },
      { title: "हिंदी और English", text: "जिस भाषा में सोचते हैं, उसी में पढ़ें। कभी भी बदलें।" },
    ],
  },
  faq: {
    h2: "Aspirants के सवाल",
    items: [
      // the answer is built from the live exams at render (liveExams above); this text is never shown
      { q: "कौन-सी परीक्षाएँ शामिल हैं?", a: "{LIVE_EXAMS_ANSWER}" },
      { q: "क्या यह सच में मुफ़्त है?", a: "हाँ। Lessons, रोज़ की practice, करेंट अफेयर्स, रोज़ के मुफ़्त mocks और कमज़ोर टॉपिक के साथ आपका result मुफ़्त हैं। Pro वैकल्पिक है।" },
      { q: "क्या हिंदी में पढ़ाई हो सकती है?", a: "हाँ। ऊपर दिए बटन से कभी भी हिंदी और English के बीच बदलें।" },
      { q: "क्या app चाहिए?", a: "नहीं। यह किसी भी फ़ोन या कंप्यूटर के browser में चलता है।" },
      { q: "Pro लेने के बाद मन बदल जाए तो?", a: "हमारी refund policy आसान शब्दों में बताती है कि पैसे कब और कैसे वापस मिलते हैं।" },
      { q: "Courage Library कौन चलाता है?", a: `Courage Library कानपुर की एक MSME-registered स्टडी लाइब्रेरी है, जो ${LANDING_FACTS.founded.hi} से चल रही है।` },
    ],
  },
  final: { h2: "आपका अगला attempt", h2b: " आज से शुरू।", text: "एक मुफ़्त mock दें और देखें कि ठीक क्या सुधारना है।" },

};
