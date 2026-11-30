import { describe, expect, it, vi } from 'vitest';
import {
    ArgumentError,
    AuthRequiredError,
    CommandExecutionError,
} from '@jackwener/opencli/errors';
import { getRegistry } from '@jackwener/opencli/registry';
import {
    getCourses,
    isChaoxingAuthResponse,
    parseBackclazzCourses,
} from './utils.js';
import {
    buildActiveListUrl,
    cleanTaskTitle,
    dedupeTasks,
    extractTaskUrl,
    mapActiveStatus,
    mapActiveType,
    matchesTaskStatus,
    matchesTaskType,
    parseActiveTask,
    parsePositiveLimit,
    selectCoursesForTasks,
    sortTasks,
    tasksCommand,
    validateStatusFilter,
} from './tasks.js';

function makeCourseListPayload(items) {
    return {
        result: 1,
        channelList: items.map(item => ({
            cpi: item.cpi ?? '100',
            content: {
                id: item.classId,
                state: item.state,
                course: {
                    data: [{ id: item.courseId, name: item.title }],
                },
            },
        })),
    };
}

function makeMockPage({ backclazzResp, activelistByCourse = {}, origin = 'https://mobilelearn.chaoxing.com' }) {
    const goto = vi.fn(async () => {});
    const evaluate = vi.fn(async (script) => {
        if (typeof script === 'string' && script.includes('location.origin')) {
            return origin;
        }
        if (typeof script === 'string' && script.includes('backclazzdata')) {
            return backclazzResp;
        }
        if (typeof script === 'string' && script.includes('activelist')) {
            const match = script.match(/courseId=([^&"]+)&classId=([^&"]+)/);
            const key = match ? `${decodeURIComponent(match[1])}:${decodeURIComponent(match[2])}` : '';
            const handler = activelistByCourse[key];
            if (typeof handler === 'function') {
                return handler(script);
            }
            return handler ?? { ok: true, status: 200, url: '', data: { result: 1, data: { activeList: [] } }, text: '', error: '' };
        }
        return null;
    });
    return { goto, evaluate };
}

describe('chaoxing/tasks — registration contract', () => {
    it('registers chaoxing/tasks with expected metadata, args, and columns', () => {
        const reg = getRegistry();
        expect(reg.get('chaoxing/tasks')).toBe(tasksCommand);
        expect(tasksCommand.site).toBe('chaoxing');
        expect(tasksCommand.name).toBe('tasks');
        expect(tasksCommand.access).toBe('read');
        expect(tasksCommand.strategy).toBe('cookie');
        expect(tasksCommand.domain).toBe('mobilelearn.chaoxing.com');
        expect(tasksCommand.columns).toEqual([
            'rank',
            'id',
            'course',
            'type',
            'title',
            'status',
            'deadline',
            'start_time',
            'end_time',
            'url',
        ]);
        const argNames = tasksCommand.args.map(a => a.name);
        expect(argNames).toEqual(['course', 'status', 'type', 'all-courses', 'limit', 'timeout']);
        const allCoursesArg = tasksCommand.args.find(a => a.name === 'all-courses');
        expect(allCoursesArg?.type).toBe('boolean');
        expect(allCoursesArg?.default).toBe(false);
    });
});

describe('chaoxing/utils — getCourses & auth detection', () => {
    it('includes state in getCourses while preserving legacy fields', async () => {
        const payload = makeCourseListPayload([
            { courseId: '101', classId: '201', cpi: '301', title: 'Java程序设计', state: 0 },
            { courseId: '102', classId: '202', cpi: '302', title: '高等数学', state: 1 },
        ]);
        const page = { evaluate: vi.fn(async () => payload) };
        const courses = await getCourses(page);
        expect(courses).toEqual([
            { courseId: '101', classId: '201', cpi: '301', title: 'Java程序设计', state: 0 },
            { courseId: '102', classId: '202', cpi: '302', title: '高等数学', state: 1 },
        ]);
    });

    it('defaults missing state to 0 in parseBackclazzCourses', () => {
        const courses = parseBackclazzCourses({
            channelList: [
                { cpi: 99, content: { id: 12, course: { data: [{ id: 34, name: '数据结构' }] } } },
            ],
        });
        expect(courses).toEqual([
            { courseId: '34', classId: '12', cpi: '99', title: '数据结构', state: 0 },
        ]);
    });

    it('detects Chaoxing auth failures from redirect URL, HTML body, or login JSON', () => {
        expect(isChaoxingAuthResponse({ url: 'https://passport2.chaoxing.com/login?fid=0' })).toBe(true);
        expect(isChaoxingAuthResponse({ text: '<title>用户登录</title>' })).toBe(true);
        expect(isChaoxingAuthResponse({ data: { result: 0, msg: '请重新登录', status: false } })).toBe(true);
        expect(isChaoxingAuthResponse({ ok: true, status: 200, data: { result: 1 } })).toBe(false);
    });
});

describe('chaoxing/tasks — pure parsing & mapping helpers', () => {
    it('validates positive integer limits without clamping', () => {
        expect(parsePositiveLimit(undefined)).toBe(20);
        expect(parsePositiveLimit(5)).toBe(5);
        expect(parsePositiveLimit('15')).toBe(15);
        expect(() => parsePositiveLimit(0)).toThrow(ArgumentError);
        expect(() => parsePositiveLimit(-3)).toThrow(ArgumentError);
        expect(() => parsePositiveLimit(1.5)).toThrow(ArgumentError);
        expect(() => parsePositiveLimit('abc')).toThrow(ArgumentError);
    });

    it('validates status filter values', () => {
        expect(validateStatusFilter('all')).toBe('all');
        expect(validateStatusFilter('upcoming')).toBe('upcoming');
        expect(() => validateStatusFilter('invalid')).toThrow(ArgumentError);
    });

    it('maps known activeType codes and formats unknown codes without sentinels', () => {
        expect(mapActiveType(2)).toBe('签到');
        expect(mapActiveType(4)).toBe('抢答');
        expect(mapActiveType(5)).toBe('主题讨论');
        expect(mapActiveType(11)).toBe('选人');
        expect(mapActiveType(14)).toBe('问卷');
        expect(mapActiveType(23)).toBe('评分');
        expect(mapActiveType(35)).toBe('分组任务');
        expect(mapActiveType(35, { isnorm: 0 })).toBe('个人任务');
        expect(mapActiveType(42)).toBe('随堂练习');
        expect(mapActiveType(43)).toBe('投票');
        expect(mapActiveType(45)).toBe('通知');
        expect(mapActiveType(54)).toBe('定时签到');
        expect(mapActiveType(74)).toBe('签退');
        expect(mapActiveType(77)).toBe('AI实践');
        expect(mapActiveType(82)).toBe('分组讨论');
        expect(mapActiveType(999)).toBe('活动#999');
        expect(mapActiveType(null)).toBe('');
        expect(mapActiveType('')).toBe('');
    });

    it('maps numeric status codes without sentinels', () => {
        expect(mapActiveStatus(0)).toBe('未开始');
        expect(mapActiveStatus(1)).toBe('进行中');
        expect(mapActiveStatus(2)).toBe('已结束');
        expect(mapActiveStatus(9)).toBe('状态#9');
        expect(mapActiveStatus(null)).toBe('');
    });

    it('cleans control characters and collapses whitespace in titles', () => {
        expect(cleanTaskTitle('AI赋能下的\u000b情绪困扰分析与应对\ufffc\n  ')).toBe('AI赋能下的 情绪困扰分析与应对');
        expect(cleanTaskTitle('  Java\t\nLab  ')).toBe('Java Lab');
        expect(cleanTaskTitle(null)).toBe('');
    });

    it('extracts stuUrl from JSON string content or falls back to item.url', () => {
        expect(extractTaskUrl({
            content: JSON.stringify({ stuUrl: 'https://ai.chaoxing.com/task/1' }),
            url: 'https://fallback.example',
        })).toBe('https://ai.chaoxing.com/task/1');

        expect(extractTaskUrl({
            content: '{bad-json',
            url: 'https://fallback.example',
        })).toBe('https://fallback.example');

        expect(extractTaskUrl({ content: '', url: '' })).toBe('');
    });

    it('parses an activeList item with exact row schema', () => {
        const parsed = parseActiveTask({
            id: 8001,
            activeType: 77,
            nameOne: '实验一\u000b环境配置',
            status: 1,
            nameFour: ' 剩余:7天 ',
            startTime: 1767225600000,
            endTime: 1767830400000,
            content: '{"stuUrl":"https://ai.chaoxing.com/exp/1"}',
        }, 'Java程序设计');

        expect(Object.keys(parsed.row)).toEqual([
            'id', 'course', 'type', 'title', 'status', 'deadline', 'start_time', 'end_time', 'url',
        ]);
        expect(parsed.row.id).toBe('8001');
        expect(parsed.row.course).toBe('Java程序设计');
        expect(parsed.row.type).toBe('AI实践');
        expect(parsed.row.title).toBe('实验一 环境配置');
        expect(parsed.row.status).toBe('进行中');
        expect(parsed.row.deadline).toBe('剩余:7天');
        expect(parsed.row.start_time).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
        expect(parsed.row.end_time).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
        expect(parsed.row.url).toBe('https://ai.chaoxing.com/exp/1');
    });

    it('builds activelist URL with showNotStartedActive=1 only for upcoming', () => {
        const course = { courseId: '101', classId: '201' };
        expect(buildActiveListUrl(course, 'all')).toContain('showNotStartedActive=0');
        expect(buildActiveListUrl(course, 'ongoing')).toContain('showNotStartedActive=0');
        expect(buildActiveListUrl(course, 'finished')).toContain('showNotStartedActive=0');
        expect(buildActiveListUrl(course, 'upcoming')).toContain('showNotStartedActive=1');
    });
});

describe('chaoxing/tasks — filtering, deduplication, and sorting', () => {
    const sampleCourses = [
        { courseId: '1', classId: '10', title: 'Java程序设计', state: 0 },
        { courseId: '1', classId: '11', title: 'Java程序设计', state: 0 },
        { courseId: '1', classId: '10', title: 'Java程序设计', state: 0 },
        { courseId: '2', classId: '20', title: '高等数学', state: 1 },
    ];

    it('selects only ongoing courses by default and includes ended courses for --all-courses or --course', () => {
        const defaultSelected = selectCoursesForTasks(sampleCourses);
        expect(defaultSelected.map(c => c.classId)).toEqual(['10', '11']);

        const allSelected = selectCoursesForTasks(sampleCourses, { allCourses: true });
        expect(allSelected.map(c => c.classId)).toEqual(['10', '11', '20']);

        const endedByName = selectCoursesForTasks(sampleCourses, { courseFilter: '高等' });
        expect(endedByName.map(c => c.classId)).toEqual(['20']);

        const caseInsensitive = selectCoursesForTasks(sampleCourses, { courseFilter: 'java' });
        expect(caseInsensitive.map(c => c.classId)).toEqual(['10', '11']);

        expect(() => selectCoursesForTasks(sampleCourses, { courseFilter: '不存在课程' }))
            .toThrow(CommandExecutionError);
    });

    it('deduplicates tasks by id while preserving empty-id tasks', () => {
        const deduped = dedupeTasks([
            parseActiveTask({ id: 100, nameOne: 'A1' }, 'C1'),
            parseActiveTask({ id: 100, nameOne: 'A1 dup' }, 'C2'),
            parseActiveTask({ id: 101, nameOne: 'A2' }, 'C1'),
            parseActiveTask({ nameOne: 'NoId1' }, 'C1'),
            parseActiveTask({ nameOne: 'NoId2' }, 'C1'),
        ]);
        expect(deduped.map(d => d.row.title)).toEqual(['A1', 'A2', 'NoId1', 'NoId2']);
    });

    it('matches Chinese keywords and English aliases in --type', () => {
        const aiTask = parseActiveTask({ id: 1, activeType: 77, nameOne: 'Lab' }, 'Java');
        const quizTask = parseActiveTask({ id: 2, activeType: 42, nameOne: 'Quiz' }, 'Java');
        const signinTask = parseActiveTask({ id: 3, activeType: 54, nameOne: 'Sign' }, 'Java');
        const groupTask = parseActiveTask({ id: 4, activeType: 35, nameOne: 'Group' }, 'Java');

        expect(matchesTaskType(aiTask, 'AI实践')).toBe(true);
        expect(matchesTaskType(aiTask, '实验')).toBe(true);
        expect(matchesTaskType(aiTask, 'practice')).toBe(true);
        expect(matchesTaskType(aiTask, 'quiz')).toBe(false);

        expect(matchesTaskType(quizTask, '测验')).toBe(true);
        expect(matchesTaskType(quizTask, 'quiz')).toBe(true);
        expect(matchesTaskType(quizTask, '随堂练习')).toBe(true);

        expect(matchesTaskType(signinTask, 'signin')).toBe(true);
        expect(matchesTaskType(signinTask, '签到')).toBe(true);

        expect(matchesTaskType(groupTask, 'group')).toBe(true);
        expect(matchesTaskType(groupTask, '分组任务')).toBe(true);
    });

    it('matches --status filter correctly', () => {
        const ongoing = parseActiveTask({ id: 1, status: 1, nameOne: 'O' }, 'C');
        const upcoming = parseActiveTask({ id: 2, status: 0, nameOne: 'U' }, 'C');
        const finished = parseActiveTask({ id: 3, status: 2, nameOne: 'F' }, 'C');

        expect(matchesTaskStatus(ongoing, 'ongoing')).toBe(true);
        expect(matchesTaskStatus(upcoming, 'ongoing')).toBe(false);
        expect(matchesTaskStatus(upcoming, 'upcoming')).toBe(true);
        expect(matchesTaskStatus(finished, 'finished')).toBe(true);
        expect(matchesTaskStatus(finished, 'all')).toBe(true);
    });

    it('sorts by status group priority and within-group time rules', () => {
        const items = [
            parseActiveTask({ id: 'fin-old', status: 2, startTime: 1000, endTime: 2000, nameOne: 'fin-old' }, 'C'),
            parseActiveTask({ id: 'fin-new', status: 2, startTime: 3000, endTime: '', nameOne: 'fin-new' }, 'C'),
            parseActiveTask({ id: 'up-none', status: 0, startTime: '', nameOne: 'up-none' }, 'C'),
            parseActiveTask({ id: 'up-late', status: 0, startTime: 9000, nameOne: 'up-late' }, 'C'),
            parseActiveTask({ id: 'up-soon', status: 0, startTime: 5000, nameOne: 'up-soon' }, 'C'),
            parseActiveTask({ id: 'on-nodl-old', status: 1, startTime: 1000, endTime: '', nameOne: 'on-nodl-old' }, 'C'),
            parseActiveTask({ id: 'on-nodl-new', status: 1, startTime: 4000, endTime: '', nameOne: 'on-nodl-new' }, 'C'),
            parseActiveTask({ id: 'on-dl-late', status: 1, startTime: 1000, endTime: 8000, nameOne: 'on-dl-late' }, 'C'),
            parseActiveTask({ id: 'on-dl-soon', status: 1, startTime: 1000, endTime: 3000, nameOne: 'on-dl-soon' }, 'C'),
        ];

        const sortedIds = sortTasks(items).map(entry => entry.row.id);
        expect(sortedIds).toEqual([
            'on-dl-soon',
            'on-dl-late',
            'on-nodl-new',
            'on-nodl-old',
            'up-soon',
            'up-late',
            'up-none',
            'fin-new',
            'fin-old',
        ]);
    });
});

describe('chaoxing/tasks — command execution & error handling', () => {
    it('fetches, dedupes, filters, sorts, and returns exact columns', async () => {
        const page = makeMockPage({
            backclazzResp: {
                ok: true,
                status: 200,
                url: 'https://mooc1-api.chaoxing.com/mycourse/backclazzdata',
                data: makeCourseListPayload([
                    { courseId: '101', classId: '201', title: 'Java程序设计', state: 0 },
                    { courseId: '101', classId: '202', title: 'Java程序设计', state: 0 },
                    { courseId: '102', classId: '203', title: '高等数学', state: 1 },
                ]),
                text: '',
                error: '',
            },
            activelistByCourse: {
                '101:201': {
                    ok: true,
                    status: 200,
                    url: '',
                    data: {
                        result: 1,
                        data: {
                            activeList: [
                                {
                                    id: 5001,
                                    activeType: 77,
                                    nameOne: '实验一\u000b面向对象',
                                    status: 1,
                                    nameFour: '剩余:3天',
                                    startTime: 1767225600000,
                                    endTime: 1767484800000,
                                    content: '{"stuUrl":"https://ai.chaoxing.com/5001"}',
                                },
                            ],
                        },
                    },
                    text: '',
                    error: '',
                },
                '101:202': {
                    ok: true,
                    status: 200,
                    url: '',
                    data: {
                        result: 1,
                        data: {
                            activeList: [
                                {
                                    id: 5001,
                                    activeType: 77,
                                    nameOne: '实验一\u000b面向对象',
                                    status: 1,
                                    nameFour: '剩余:3天',
                                    startTime: 1767225600000,
                                    endTime: 1767484800000,
                                    content: '{"stuUrl":"https://ai.chaoxing.com/5001"}',
                                },
                                {
                                    id: 5002,
                                    activeType: 2,
                                    nameOne: '课堂签到',
                                    status: 2,
                                    nameFour: '11-28 08:00',
                                    startTime: 1764288000000,
                                    endTime: 1764288600000,
                                },
                            ],
                        },
                    },
                    text: '',
                    error: '',
                },
            },
        });

        const rows = await tasksCommand.func(page, { limit: 10 });
        expect(rows).toHaveLength(2);
        expect(Object.keys(rows[0])).toEqual(tasksCommand.columns);
        expect(rows[0].rank).toBe(1);
        expect(rows[0].id).toBe('5001');
        expect(rows[0].title).toBe('实验一 面向对象');
        expect(rows[0].url).toBe('https://ai.chaoxing.com/5001');
        expect(rows[1].rank).toBe(2);
        expect(rows[1].id).toBe('5002');
        expect(rows[1].type).toBe('签到');
    });

    it('rejects non-positive limit before hitting browser', async () => {
        const page = makeMockPage({ backclazzResp: {} });
        await expect(tasksCommand.func(page, { limit: 0 })).rejects.toThrow(ArgumentError);
        expect(page.evaluate).not.toHaveBeenCalled();
    });

    it('throws AuthRequiredError when backclazzdata indicates login required or empty', async () => {
        const loginPage = makeMockPage({
            backclazzResp: {
                ok: true,
                status: 200,
                url: '',
                data: { result: 0, msg: '请重新登录', status: false },
                text: '',
                error: '',
            },
        });
        await expect(tasksCommand.func(loginPage, {})).rejects.toThrow(AuthRequiredError);

        const emptyPage = makeMockPage({
            backclazzResp: {
                ok: true,
                status: 200,
                url: '',
                data: { result: 1, channelList: [] },
                text: '',
                error: '',
            },
        });
        await expect(tasksCommand.func(emptyPage, {})).rejects.toThrow(AuthRequiredError);
    });

    it('throws AuthRequiredError if activelist redirects to passport2 login', async () => {
        const page = makeMockPage({
            backclazzResp: {
                ok: true,
                status: 200,
                url: '',
                data: makeCourseListPayload([{ courseId: '101', classId: '201', title: 'Java', state: 0 }]),
                text: '',
                error: '',
            },
            activelistByCourse: {
                '101:201': {
                    ok: false,
                    status: 200,
                    url: 'https://passport2.chaoxing.com/login?refer=...',
                    data: null,
                    text: '',
                    error: '',
                },
            },
        });
        await expect(tasksCommand.func(page, {})).rejects.toThrow(AuthRequiredError);
    });

    it('throws CommandExecutionError when all target courses fail, and skips partial failures', async () => {
        const allFailPage = makeMockPage({
            backclazzResp: {
                ok: true,
                status: 200,
                url: '',
                data: makeCourseListPayload([{ courseId: '101', classId: '201', title: 'Java', state: 0 }]),
                text: '',
                error: '',
            },
            activelistByCourse: {
                '101:201': { ok: false, status: 500, url: '', data: null, text: '', error: 'Failed to fetch' },
            },
        });
        await expect(tasksCommand.func(allFailPage, {})).rejects.toThrow(CommandExecutionError);

        const partialPage = makeMockPage({
            backclazzResp: {
                ok: true,
                status: 200,
                url: '',
                data: makeCourseListPayload([
                    { courseId: '101', classId: '201', title: 'Java', state: 0 },
                    { courseId: '102', classId: '202', title: '离散数学', state: 0 },
                ]),
                text: '',
                error: '',
            },
            activelistByCourse: {
                '101:201': { ok: false, status: 500, url: '', data: null, text: '', error: 'Failed to fetch' },
                '102:202': {
                    ok: true,
                    status: 200,
                    url: '',
                    data: {
                        result: 1,
                        data: {
                            activeList: [{ id: 9001, activeType: 2, nameOne: '签到1', status: 1 }],
                        },
                    },
                    text: '',
                    error: '',
                },
            },
        });
        const rows = await tasksCommand.func(partialPage, {});
        expect(rows).toHaveLength(1);
        expect(rows[0].course).toBe('离散数学');
        expect(rows[0].id).toBe('9001');
    });
});
