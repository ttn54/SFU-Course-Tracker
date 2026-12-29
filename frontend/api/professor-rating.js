const RMP_GRAPHQL_URL = 'https://www.ratemyprofessors.com/graphql';
const SFU_SCHOOL_ID = 'U2Nob29sLTE0ODI='; // Base64("School-1482")

const TEACHER_SEARCH_QUERY = `
query TeacherSearchResultsPageQuery($query: TeacherSearchQuery!) {
  search: newSearch {
    teachers(query: $query, first: 8) {
      edges {
        cursor
        node {
          id
          legacyId
          firstName
          lastName
          avgRating
          numRatings
          wouldTakeAgainPercent
          avgDifficulty
          department
          school {
            id
            name
          }
        }
      }
    }
  }
}
`;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ detail: 'Method not allowed' });
  }

  const name = String(req.query?.name || '').trim();
  if (!name) {
    return res.status(400).json({ detail: 'Missing professor name query parameter' });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(RMP_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        Authorization: 'Basic dGVzdDp0ZXN0',
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        Origin: 'https://www.ratemyprofessors.com',
        Referer: 'https://www.ratemyprofessors.com/',
      },
      body: JSON.stringify({
        query: TEACHER_SEARCH_QUERY,
        variables: {
          query: {
            text: name,
            schoolID: SFU_SCHOOL_ID,
          },
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      return res.status(200).json({ found: false, message: `No ratings found for ${name}` });
    }

    const payload = await response.json();
    const edges = payload?.data?.search?.teachers?.edges || [];
    const sfuProfessors = edges
      .map((edge) => edge?.node)
      .filter((node) => node?.school?.id === SFU_SCHOOL_ID);

    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');

    if (sfuProfessors.length === 0) {
      return res.status(200).json({
        found: false,
        message: `No ratings found for ${name}`,
      });
    }

    const professor = sfuProfessors[0];
    const wouldTakeAgainRaw = professor.wouldTakeAgainPercent;

    return res.status(200).json({
      found: true,
      data: {
        name: `${professor.firstName || ''} ${professor.lastName || ''}`.trim(),
        rmpId: String(professor.legacyId || ''),
        rating: Number(professor.avgRating || 0),
        numRatings: Number(professor.numRatings || 0),
        wouldTakeAgain:
          wouldTakeAgainRaw !== null && wouldTakeAgainRaw !== undefined && wouldTakeAgainRaw !== -1
            ? Number(wouldTakeAgainRaw)
            : null,
        difficulty: professor.avgDifficulty ? Number(professor.avgDifficulty) : null,
        department: professor.department || '',
      },
    });
  } catch {
    return res.status(200).json({
      found: false,
      message: `No ratings found for ${name}`,
    });
  }
}
