export interface APISection {
  id: string;
  course_id: string;
  section_code: string;
  instructor: string;
  schedule: string;
  location: string;
  seats_total: number;
  seats_available: number;
  waitlist_total: number;
  waitlist_available: number;
}

export interface APICourse {
  id: string;
  department: string;
  number: string;
  title: string;
  description: string;
  credits: number;
  prerequisites_text?: string;
  prerequisites_logic?: PrerequisiteLogicNode | null;
  sections: APISection[];
}

export interface PrerequisiteLogicNode {
  type: 'COURSE' | 'AND' | 'OR' | 'UNKNOWN';
  course?: string;
  expression?: string;
  children?: PrerequisiteLogicNode[];
}

export interface PrerequisiteCatalogCourse {
  course_id: string;
  dept: string;
  number: string;
  title: string;
  credits: number;
  prerequisites: string;
  prerequisites_logic: PrerequisiteLogicNode | null;
}

export interface SuggestedCourse extends PrerequisiteCatalogCourse {
  is_eligible: boolean;
  missing_prerequisites: string[];
}

const coursesCache = new Map<string, unknown[]>();
let departmentsCache: string[] | null = null;
let prerequisitesCache: PrerequisiteCatalogCourse[] | null = null;

function normalizeCourseId(courseId: string): string {
  const cleaned = courseId.replace(/\s+/g, '').toUpperCase();
  if (cleaned.includes('-')) return cleaned;
  const idx = cleaned.search(/\d/);
  if (idx > 0) {
    return `${cleaned.slice(0, idx)}-${cleaned.slice(idx)}`;
  }
  return cleaned;
}

function validateLogicTree(
  tree: PrerequisiteLogicNode,
  completed: Set<string>
): { isValid: boolean; missing: string[] } {
  if (tree.type === 'COURSE') {
    const course = tree.course ? normalizeCourseId(tree.course) : '';
    if (course && completed.has(course)) {
      return { isValid: true, missing: [] };
    }
    return { isValid: false, missing: course ? [course] : [] };
  }

  if (tree.type === 'AND') {
    let allValid = true;
    const allMissing: string[] = [];
    for (const child of tree.children || []) {
      const res = validateLogicTree(child, completed);
      if (!res.isValid) {
        allValid = false;
        allMissing.push(...res.missing);
      }
    }
    return { isValid: allValid, missing: allMissing };
  }

  if (tree.type === 'OR') {
    const allOptions = new Set<string>();
    for (const child of tree.children || []) {
      const res = validateLogicTree(child, completed);
      if (res.isValid) {
        return { isValid: true, missing: [] };
      }
      res.missing.forEach((m) => allOptions.add(m));
    }
    return { isValid: false, missing: Array.from(allOptions) };
  }

  return { isValid: false, missing: [] };
}

function hasAnyPrerequisite(tree: PrerequisiteLogicNode, completed: Set<string>): boolean {
  if (tree.type === 'COURSE') {
    return Boolean(tree.course && completed.has(normalizeCourseId(tree.course)));
  }
  if (tree.type === 'AND' || tree.type === 'OR') {
    return (tree.children || []).some((child) => hasAnyPrerequisite(child, completed));
  }
  return false;
}

function hasRealPrerequisites(tree: PrerequisiteLogicNode): boolean {
  if (tree.type === 'COURSE') return true;
  if (tree.type === 'AND' || tree.type === 'OR') {
    return (tree.children || []).some((child) => hasRealPrerequisites(child));
  }
  return false;
}

export const api = {
  // Get all courses for a term from static CDN JSON
  async getAllCourses(term: string = 'spring', year: string = '2027'): Promise<unknown[]> {
    const key = `${term.toLowerCase()}_${year}`;
    const cached = coursesCache.get(key);
    if (cached) return cached;

    let response = await fetch(`/data/${key}_all_courses.json`);
    if (!response.ok) {
      response = await fetch('/data/spring_2027_all_courses.json');
    }
    if (!response.ok) throw new Error('Failed to fetch all courses');

    const data = (await response.json()) as unknown[];
    coursesCache.set(key, data);
    return data;
  },

  // Get all departments from static CDN JSON
  async getDepartments(): Promise<string[]> {
    if (departmentsCache) return departmentsCache;
    const response = await fetch('/data/departments.json');
    if (!response.ok) throw new Error('Failed to fetch departments');
    departmentsCache = (await response.json()) as string[];
    return departmentsCache;
  },

  // Get prerequisite catalog from static CDN JSON
  async getPrerequisitesCatalog(): Promise<PrerequisiteCatalogCourse[]> {
    if (prerequisitesCache) return prerequisitesCache;
    const response = await fetch('/data/prerequisites.json');
    if (!response.ok) throw new Error('Failed to fetch prerequisites catalog');
    prerequisitesCache = (await response.json()) as PrerequisiteCatalogCourse[];
    return prerequisitesCache;
  },

  // Validate prerequisites locally against the parsed prerequisite trees
  async validatePrerequisites(
    targetCourse: string,
    transcript: string[]
  ): Promise<{ is_valid: boolean; missing_courses: string[] }> {
    const catalog = await this.getPrerequisitesCatalog();
    const normalizedTarget = normalizeCourseId(targetCourse);
    const course = catalog.find((c) => normalizeCourseId(c.course_id) === normalizedTarget);

    if (!course || !course.prerequisites_logic || !hasRealPrerequisites(course.prerequisites_logic)) {
      return { is_valid: true, missing_courses: [] };
    }

    const completedSet = new Set(transcript.map(normalizeCourseId));
    const { isValid, missing } = validateLogicTree(course.prerequisites_logic, completedSet);
    return { is_valid: isValid, missing_courses: missing };
  },

  // Suggest eligible / partially-unlocked courses locally against prerequisites.json
  async suggestNextCourses(transcript: string[], limit: number = 5000): Promise<SuggestedCourse[]> {
    const catalog = await this.getPrerequisitesCatalog();
    const completedSet = new Set(transcript.map(normalizeCourseId));
    const suggestions: SuggestedCourse[] = [];

    for (const course of catalog) {
      if (completedSet.has(normalizeCourseId(course.course_id))) {
        continue;
      }

      if (course.prerequisites_logic) {
        const { isValid, missing } = validateLogicTree(course.prerequisites_logic, completedSet);
        const hasAny = hasAnyPrerequisite(course.prerequisites_logic, completedSet);
        const hasReal = hasRealPrerequisites(course.prerequisites_logic);

        if (isValid || hasAny || !hasReal) {
          const eligible = isValid || !hasReal;
          suggestions.push({
            ...course,
            is_eligible: eligible,
            missing_prerequisites: eligible ? [] : missing,
          });
        }
      } else {
        suggestions.push({
          ...course,
          is_eligible: true,
          missing_prerequisites: [],
        });
      }
    }

    return suggestions.slice(0, limit);
  },

  // Get live enrollment data for a single course via Vercel Serverless Function
  async getLiveEnrollment(
    dept: string,
    number: string,
    section: string,
    term: string = '2027/spring'
  ): Promise<{
    dept: string;
    number: string;
    section: string;
    enrolled: string;
    waitlist: string;
    timestamp: string;
  }> {
    const params = new URLSearchParams({ dept, number, section, term });
    const response = await fetch(`/api/enrollment?${params.toString()}`);
    if (!response.ok) throw new Error('Failed to fetch enrollment');
    return response.json();
  },

  // Get live enrollment data for multiple courses at once via Vercel Serverless Function
  async getBatchEnrollment(
    courses: Array<{ dept: string; number: string; section: string }>,
    term: string = '2027/spring'
  ): Promise<
    Array<{
      dept: string;
      number: string;
      section: string;
      enrolled: string;
      waitlist: string;
      timestamp: string;
    }>
  > {
    const response = await fetch(`/api/enrollment?term=${encodeURIComponent(term)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(courses),
    });
    if (!response.ok) throw new Error('Failed to fetch batch enrollment');
    return response.json();
  },

  // Get professor rating from RateMyProfessors via Vercel Serverless Function
  async getProfessorRating(professorName: string): Promise<{
    found: boolean;
    data?: {
      name: string;
      rmpId: string;
      rating: number;
      numRatings: number;
      wouldTakeAgain?: number;
      difficulty?: number;
      department: string;
    };
    message?: string;
  }> {
    const response = await fetch(
      `/api/professor-rating?name=${encodeURIComponent(professorName)}`
    );
    if (!response.ok) throw new Error('Failed to fetch professor rating');
    return response.json();
  },
};
