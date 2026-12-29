const COURSYS_URL = 'https://coursys.sfu.ca/browse/info';

const TERM_MAP = {
  spring: 'sp',
  summer: 'su',
  fall: 'fa',
};

const ENROLLMENT_RE = /Enrolment\s*(\d+)\s*out of\s*(\d+)/i;
const WAITLIST_PATTERNS = [
  /\((\d+)\s+on\s+waitlist\)/i,
  /waitlist:\s*(\d+)/i,
  /(\d+)\s+on\s+waitlist/i,
];

function buildCourSysId(year, season, dept, number, section) {
  const termCode = TERM_MAP[season.toLowerCase()] || season.toLowerCase().slice(0, 2);
  let sectionCode = section.toLowerCase();
  const match = sectionCode.match(/^([a-z])(\d)/);
  if (match) {
    sectionCode = `${match[1]}${match[2]}`;
  }
  return `${year}${termCode}-${dept.toLowerCase()}-${number.toLowerCase()}-${sectionCode}`;
}

async function fetchEnrollment(year, season, dept, number, section) {
  const coursysId = buildCourSysId(year, season, dept, number, section);
  const url = `${COURSYS_URL}/${coursysId}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'SFU-Course-Tracker/1.0 (Educational Project)',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      return { enrolled: 'N/A', waitlist: '0' };
    }

    const html = await response.text();
    // Strip HTML tags into plain text so regex matches just like BeautifulSoup.get_text()
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');

    const enrollmentMatch = text.match(ENROLLMENT_RE);
    const enrolled = enrollmentMatch ? `${enrollmentMatch[1]}/${enrollmentMatch[2]}` : 'N/A';

    let waitlist = '0';
    for (const pattern of WAITLIST_PATTERNS) {
      const wm = text.match(pattern);
      if (wm) {
        waitlist = wm[1];
        break;
      }
    }

    return { enrolled, waitlist };
  } catch {
    return { enrolled: 'N/A', waitlist: '0' };
  }
}

export default async function handler(req, res) {
  const term = String(req.query?.term || '2027/spring');
  const [year = '2027', season = 'spring'] = term.split('/');

  if (req.method === 'GET') {
    const dept = String(req.query?.dept || '').trim();
    const number = String(req.query?.number || '').trim();
    const section = String(req.query?.section || '').trim();

    if (!dept || !number || !section) {
      return res.status(400).json({ detail: 'Missing dept, number, or section query parameter' });
    }

    const { enrolled, waitlist } = await fetchEnrollment(year, season, dept, number, section);
    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
    return res.status(200).json({
      dept: dept.toUpperCase(),
      number,
      section: section.toUpperCase(),
      enrolled,
      waitlist,
      timestamp: new Date().toISOString(),
      term,
    });
  }

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const courses = Array.isArray(body) ? body : Array.isArray(body?.courses) ? body.courses : [];

    // Deduplicate CourSys lookups when multiple sections share one base ID (e.g. D100 & D101 -> d1)
    const uniquePromises = new Map();
    for (const course of courses) {
      const dept = String(course?.dept || '').trim();
      const number = String(course?.number || '').trim();
      const section = String(course?.section || '').trim();
      if (!dept || !number || !section) continue;
      const cid = buildCourSysId(year, season, dept, number, section);
      if (!uniquePromises.has(cid)) {
        uniquePromises.set(cid, fetchEnrollment(year, season, dept, number, section));
      }
    }

    const resolvedMap = new Map();
    await Promise.all(
      Array.from(uniquePromises.entries()).map(async ([cid, promise]) => {
        resolvedMap.set(cid, await promise);
      })
    );

    const timestamp = new Date().toISOString();
    const results = [];
    for (const course of courses) {
      const dept = String(course?.dept || '').trim();
      const number = String(course?.number || '').trim();
      const section = String(course?.section || '').trim();
      if (!dept || !number || !section) continue;
      const cid = buildCourSysId(year, season, dept, number, section);
      const { enrolled, waitlist } = resolvedMap.get(cid) || { enrolled: 'N/A', waitlist: '0' };
      results.push({
        dept: dept.toUpperCase(),
        number,
        section: section.toUpperCase(),
        enrolled,
        waitlist,
        timestamp,
      });
    }

    return res.status(200).json(results);
  }

  return res.status(405).json({ detail: 'Method not allowed' });
}
