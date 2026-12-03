// Shared citizen-issue topic map (Hindi + English keywords).
// Used by the Issue Heatmap (app.js) and the RAG assistant (rag-chatbot.js).
// UP NeVA question subjects are written in Hindi, so every topic MUST carry
// Hindi keys — an English-only lookup silently returns zero matches.

export const ISSUE_TOPICS = [
  {
    id: 'roads',
    label: 'Roads & Bridges',
    en: ['road', 'roads', 'bridge', 'bridges', 'highway', 'street', 'culvert', 'pwd'],
    keys: ['सड़क', 'मार्ग', 'पुल', 'लोक निर्माण', 'राजमार्ग', 'सेतु', 'road', 'bridge'],
  },
  {
    id: 'health',
    label: 'Healthcare & Hospitals',
    en: ['health', 'healthcare', 'hospital', 'hospitals', 'doctor', 'doctors', 'medical', 'medicine', 'disease', 'ayushman'],
    keys: ['चिकित्सा', 'स्वास्थ्य', 'अस्पताल', 'डाक्टर', 'डॉक्टर', 'रोग', 'आयुष्मान', 'medical', 'health'],
  },
  {
    id: 'edu',
    label: 'Education & Schools',
    en: ['education', 'school', 'schools', 'college', 'colleges', 'teacher', 'teachers', 'university', 'student', 'students'],
    keys: ['शिक्षा', 'विद्यालय', 'स्कूल', 'कॉलेज', 'शिक्षक', 'विश्वविद्यालय', 'छात्र', 'school', 'education'],
  },
  {
    id: 'agri',
    label: 'Farmers & Irrigation',
    en: ['farmer', 'farmers', 'agriculture', 'irrigation', 'crop', 'crops', 'sugarcane', 'canal', 'fertiliser', 'fertilizer', 'wheat', 'paddy'],
    keys: ['कृषि', 'किसान', 'सिंचाई', 'गन्ना', 'नहर', 'खाद', 'फसल', 'धान', 'गेहूं', 'farmer'],
  },
  {
    id: 'power',
    label: 'Electricity & Energy',
    en: ['electricity', 'power', 'energy', 'transformer', 'outage', 'bijli'],
    keys: ['ऊर्जा', 'बिजली', 'विद्युत', 'ट्रांसफार्मर', 'पॉवर', 'power', 'electric'],
  },
  {
    id: 'water',
    label: 'Water & Sanitation',
    en: ['water', 'drinking', 'sanitation', 'sewer', 'sewage', 'flood', 'floods', 'tap'],
    keys: ['जल', 'पेयजल', 'नल', 'सीवर', 'स्वच्छ', 'बाढ़', 'water'],
  },
  {
    id: 'law',
    label: 'Law, Police & Land',
    en: ['police', 'crime', 'law', 'land', 'revenue', 'station', 'security'],
    keys: ['पुलिस', 'गृह', 'अपराध', 'राजस्व', 'भूमि', 'थाना', 'कानून', 'police'],
  },
  {
    id: 'welfare',
    label: 'Jobs, Housing & Welfare',
    en: ['job', 'jobs', 'employment', 'housing', 'house', 'pension', 'labour', 'labor', 'women', 'youth', 'ration', 'welfare'],
    keys: ['रोजगार', 'आवास', 'पेंशन', 'श्रम', 'महिला', 'युवा', 'राशन', 'कल्याण'],
  },
];

/**
 * Expand a list of user search tokens into the terms actually present in the
 * data. An English token that names a known topic also yields that topic's
 * Hindi keys, so "roads" can match "सड़क".
 * Returns { terms, topics } — topics are the labels that matched, for display.
 */
export function expandTopicTokens(tokens) {
  const terms = new Set();
  const topics = [];
  for (const t of tokens) {
    terms.add(t);
    for (const topic of ISSUE_TOPICS) {
      if (topic.en.includes(t) || topic.keys.includes(t)) {
        if (!topics.includes(topic.label)) topics.push(topic.label);
        topic.keys.forEach(k => terms.add(k.toLowerCase()));
      }
    }
  }
  return { terms: Array.from(terms), topics };
}
