import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CourseSection, CourseGroup } from '../types';
import { PrerequisiteParser } from '../utils/prerequisiteParser';

// Helper to check for time conflicts
const hasTimeConflict = (section1: CourseSection, section2: CourseSection): boolean => {
  for (const sched1 of section1.schedule) {
    for (const sched2 of section2.schedule) {
      // Check if same day
      if (sched1.day === sched2.day) {
        // Convert time strings to minutes for comparison
        const start1 = timeToMinutes(sched1.startTime);
        const end1 = timeToMinutes(sched1.endTime);
        const start2 = timeToMinutes(sched2.startTime);
        const end2 = timeToMinutes(sched2.endTime);
        
        // Check if times overlap
        if (start1 < end2 && start2 < end1) {
          return true;
        }
      }
    }
  }
  return false;
};

const timeToMinutes = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

// ── Term helpers ────────────────────────────────────────────────
/** Convert "Spring 2027" → "2027/spring" (API format) */
export function termToApiFormat(term: string): string {
  const [season, year] = term.split(' ');
  return `${year}/${season.toLowerCase()}`;
}

/** Convert "Spring 2027" → { term: "spring", year: "2027" } */
export function termToParts(term: string): { term: string; year: string } {
  const [season, year] = term.split(' ');
  return { term: season.toLowerCase(), year };
}

/** Convert "Spring 2027" → "2027sp" (CourSys format) */
export function termToCourSysCode(term: string): string {
  const seasonMap: Record<string, string> = {
    spring: 'sp',
    summer: 'su',
    fall: 'fa',
  };
  const [season, year] = term.split(' ');
  return `${year}${seasonMap[season.toLowerCase()] || 'sp'}`;
}

// ── Settings type ──────────────────────────────────────────────
export interface AppSettings {
  show24HourTime: boolean;
  showEnrollmentStats: boolean;
  autoSave: boolean;
}

const DEFAULT_SETTINGS: AppSettings = {
  show24HourTime: false,
  showEnrollmentStats: true,
  autoSave: true,
};

// ── Available terms ────────────────────────────────────────────
export const AVAILABLE_TERMS = ['Spring 2027', 'Summer 2027'];

interface CourseStore {
  courseGroups: CourseGroup[];
  completedCourses: string[];
  selectedTerm: string;
  settings: AppSettings;
  setCompletedCourses: (courses: string[]) => void;
  setSelectedTerm: (term: string) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  addCourseGroup: (group: CourseGroup) => Promise<{success: boolean; error?: string}>;
  removeCourseGroup: (courseKey: string) => void;
  scheduleSection: (courseKey: string, sectionId: string, combinedSection?: CourseSection) => {success: boolean; error?: string};
  unscheduleSection: (courseKey: string) => void;
  clearAll: () => void;
  getTotalCredits: () => number;
  getScheduledCourses: () => CourseSection[];
  getUnscheduledGroups: () => CourseGroup[];
  checkPrerequisites: (courseKey: string, prereqString?: string) => Promise<{valid: boolean; missing: string[]}>;
  parsePrerequisites: (prereqString: string) => { andGroups: string[][], orGroups: string[][] };
}

export const useCourseStore = create<CourseStore>()(
  persist(
    (set, get) => ({
  courseGroups: [],
  completedCourses: [],
  selectedTerm: AVAILABLE_TERMS[0],
  settings: { ...DEFAULT_SETTINGS },
  
  setCompletedCourses: (courses: string[]) => {
    set({ completedCourses: courses });
  },

  setSelectedTerm: (term: string) => {
    set({ selectedTerm: term });
  },

  updateSettings: (patch: Partial<AppSettings>) => {
    set((state) => ({
      settings: { ...state.settings, ...patch },
    }));
  },
  
  addCourseGroup: async (group: CourseGroup): Promise<{success: boolean; error?: string}> => {
    // Check if course already exists
    const exists = get().courseGroups.some(g => g.courseKey === group.courseKey);
    if (exists) {
      return { success: false, error: 'Course already added' };
    }
    
    set((state) => ({
      courseGroups: [...state.courseGroups, group],
    }));
    
    return { success: true };
  },
  
  removeCourseGroup: (courseKey: string) => {
    set((state) => ({
      courseGroups: state.courseGroups.filter((g) => g.courseKey !== courseKey),
    }));
  },
  
  scheduleSection: (courseKey: string, sectionId: string, combinedSection?: CourseSection): {success: boolean; error?: string} => {
    const state = get();
    const group = state.courseGroups.find(g => g.courseKey === courseKey);
    if (!group) return { success: false, error: 'Course not found' };
    
    const section = combinedSection || group.sections.find(s => s.id === sectionId);
    if (!section) return { success: false, error: 'Section not found' };
    
    // Check for time conflicts with already scheduled courses
    const scheduledCourses = state.getScheduledCourses();
    for (const scheduled of scheduledCourses) {
      if (hasTimeConflict(section, scheduled)) {
        return {
          success: false,
          error: `Time conflict with ${scheduled.dept} ${scheduled.number} (${scheduled.section})`
        };
      }
    }
    
    set((state) => ({
      courseGroups: state.courseGroups.map((g) =>
        g.courseKey === courseKey
          ? { 
              ...g, 
              isScheduled: true, 
              scheduledSectionId: sectionId,
              combinedSection: combinedSection
            }
          : g
      ),
    }));
    
    return { success: true };
  },
  
  unscheduleSection: (courseKey: string) => {
    set((state) => ({
      courseGroups: state.courseGroups.map((g) =>
        g.courseKey === courseKey
          ? { ...g, isScheduled: false, scheduledSectionId: undefined }
          : g
      ),
    }));
  },
  
  clearAll: () => {
    set({ courseGroups: [] });
  },
  
  getTotalCredits: () => {
    const { courseGroups } = get();
    return courseGroups
      .filter((g) => g.isScheduled && g.scheduledSectionId)
      .reduce((sum, group) => {
        const section = group.sections.find((s) => s.id === group.scheduledSectionId);
        return sum + (section?.credits || 0);
      }, 0);
  },
  
  getScheduledCourses: () => {
    const { courseGroups } = get();
    return courseGroups
      .filter((g) => g.isScheduled && g.scheduledSectionId)
      .map((g) => {
        const section = g.sections.find((s) => s.id === g.scheduledSectionId);
        // If combined section was stored, use it; otherwise use original section
        return g.combinedSection || section;
      })
      .filter((s): s is CourseSection => Boolean(s));
  },
  
  getUnscheduledGroups: () => {
    const { courseGroups } = get();
    return courseGroups.filter((g) => !g.isScheduled);
  },
  
  checkPrerequisites: async (courseKey: string, prereqString?: string): Promise<{valid: boolean; missing: string[]}> => {
    const { completedCourses } = get();
    
    // Try client-side parsing first if prereqString is provided
    if (prereqString) {
      try {
        const tree = PrerequisiteParser.parse(prereqString);
        const result = PrerequisiteParser.checkPrerequisites(tree, completedCourses);
        return {
          valid: result.satisfied,
          missing: result.missing
        };
      } catch (error) {
        console.error('Client-side prerequisite parsing failed:', error);
      }
    }
    
    // Fallback to backend API
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1'}/validate/prereqs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target_course: courseKey,
          transcript: completedCourses
        })
      });
      
      if (response.ok) {
        const data = await response.json();
        return {
          valid: data.is_valid,
          missing: data.missing_courses || []
        };
      }
    } catch (error) {
      console.error('Backend prerequisite check failed:', error);
    }
    
    // On error, allow the course (fail open)
    return { valid: true, missing: [] };
  },
  
  parsePrerequisites: (prereqString: string) => {
    return PrerequisiteParser.getStructuredPrereqs(prereqString);
  },
}),
    {
      name: 'course-storage',
      partialize: (state) => ({
        courseGroups: state.courseGroups,
        completedCourses: state.completedCourses,
        selectedTerm: state.selectedTerm,
        settings: state.settings,
      }),
      merge: (persistedState, currentState) => {
        const merged = { ...currentState, ...(persistedState as Partial<CourseStore>) };
        if (!AVAILABLE_TERMS.includes(merged.selectedTerm)) {
          merged.selectedTerm = AVAILABLE_TERMS[0];
        }
        return merged;
      },
    }
  )
);
