import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError, AuthRequiredError, CommandExecutionError } from '@jackwener/opencli/errors';
import {
    BACKCLAZZ_URL,
    MOBILELEARN_ORIGIN,
    fetchChaoxingResponse,
    formatTimestamp,
    initMobileLearnSession,
    isChaoxingAuthResponse,
    parseBackclazzCourses,
    sleep,
} from './utils.js';

const CHAOXING_AUTH_DOMAIN = 'chaoxing.com';
const VALID_STATUS_FILTERS = new Set(['all', 'ongoing', 'finished', 'upcoming']);

export const ACTIVE_TYPE_MAP = Object.freeze({
    2: '签到',
    4: '抢答',
    5: '主题讨论',
    11: '选人',
    14: '问卷',
    17: '直播',
    19: '作业',
    23: '评分',
    34: '通知',
    35: '分组任务',
    42: '随堂练习',
    43: '投票',
    44: '资源',
    45: '通知',
    46: '群聊',
    47: '计时器',
    48: '课程章节',
    49: '白板',
    50: '主题讨论',
    51: '同步课堂',
    54: '定时签到',
    56: '泛雅课堂',
    57: 'PPT文档',
    58: '教案',
    59: '抽签',
    60: '教案',
    61: 'WORD文档',
    62: 'PDF文档',
    63: '阅读任务',
    64: '腾讯会议',
    68: '互动练习',
    74: '签退',
    75: '思政资源库',
    77: 'AI实践',
    79: 'EXCEL文档',
    80: '抽签',
    82: '分组讨论',
    83: '截图提问',
});

export const TYPE_FILTER_ALIASES = Object.freeze({
    signin: [2, 54],
    'sign-in': [2, 54],
    sign_in: [2, 54],
    checkin: [2, 54],
    'check-in': [2, 54],
    签到: [2, 54],
    定时签到: [54],
    signout: [74],
    'sign-out': [74],
    sign_out: [74],
    checkout: [74],
    'check-out': [74],
    签退: [74],
    practice: [77],
    experiment: [77],
    ai: [77],
    ai实践: [77],
    ai实验: [77],
    实验: [77],
    实践: [77],
    quiz: [42],
    test: [42],
    测验: [42],
    随堂练习: [42],
    练习: [42, 68],
    互动练习: [68],
    discuss: [5, 50, 82],
    discussion: [5, 50, 82],
    讨论: [5, 50, 82],
    主题讨论: [5, 50],
    分组讨论: [82],
    group: [35],
    分组任务: [35],
    个人任务: [35],
    survey: [14],
    questionnaire: [14],
    问卷: [14],
    vote: [43],
    poll: [43],
    投票: [43],
    rush: [4],
    抢答: [4],
    pick: [11],
    select: [11],
    选人: [11],
    rate: [23],
    score: [23],
    评分: [23],
    notice: [34, 45],
    announcement: [34, 45],
    通知: [34, 45],
    live: [17, 51, 56],
    直播: [17],
    同步课堂: [51],
    泛雅课堂: [56],
    doc: [57, 61, 62, 79],
    document: [57, 61, 62, 79],
    文档: [57, 61, 62, 79],
    meeting: [64],
    腾讯会议: [64],
    draw: [59, 80],
    lottery: [59, 80],
    抽签: [59, 80],
    read: [63],
    reading: [63],
    阅读: [63],
    阅读任务: [63],
    timer: [47],
    计时器: [47],
    whiteboard: [49],
    白板: [49],
    chat: [46],
    群聊: [46],
    resource: [44, 75],
    资源: [44, 75],
});

/** Validate positive integer limit argument without silent clamping. */
export function parsePositiveLimit(rawLimit, defaultValue = 20) {
    if (rawLimit === undefined || rawLimit === null || rawLimit === '') {
        return defaultValue;
    }
    const num = Number(rawLimit);
    if (!Number.isInteger(num) || num <= 0) {
        throw new ArgumentError(`Argument "limit" must be a positive integer. Received: "${rawLimit}"`);
    }
    return num;
}

/** Validate status filter argument. */
export function validateStatusFilter(rawStatus = 'all') {
    const status = String(rawStatus ?? 'all').trim();
    if (!VALID_STATUS_FILTERS.has(status)) {
        throw new ArgumentError(
            `Argument "status" must be one of: ${[...VALID_STATUS_FILTERS].join(', ')}. Received: "${rawStatus}"`,
        );
    }
    return status;
}

/** Map activeType code to human-readable Chinese label without sentinel fallbacks. */
export function mapActiveType(activeType, item = null) {
    if (activeType == null || activeType === '')
        return '';
    const code = Number(activeType);
    if (!Number.isFinite(code)) {
        const str = String(activeType).trim();
        return str ? `活动#${str}` : '';
    }
    if (code === 35 && item && (Number(item.isnorm) === 0 || Number(item.isSpecialPersonalTask) === 1)) {
        return '个人任务';
    }
    if (Object.hasOwn(ACTIVE_TYPE_MAP, code)) {
        return ACTIVE_TYPE_MAP[code];
    }
    return `活动#${code}`;
}

/** Map numeric activity status (0/1/2) to Chinese label without sentinel fallbacks. */
export function mapActiveStatus(status) {
    if (status == null || status === '')
        return '';
    const code = Number(status);
    if (code === 0)
        return '未开始';
    if (code === 1)
        return '进行中';
    if (code === 2)
        return '已结束';
    if (Number.isFinite(code))
        return `状态#${code}`;
    const str = String(status).trim();
    return str ? `状态#${str}` : '';
}

/** Strip control characters (e.g. \u000b, \ufffc) and collapse whitespace in task titles. */
export function cleanTaskTitle(rawTitle) {
    if (rawTitle == null)
        return '';
    return String(rawTitle)
        .replace(/[\u0000-\u001f\u007f\ufffc]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Safely extract student activity URL from content.stuUrl JSON or fallback item.url. */
export function extractTaskUrl(item) {
    let parsedContent = null;
    const rawContent = item?.content;
    if (typeof rawContent === 'string') {
        const trimmed = rawContent.trim();
        if (trimmed.startsWith('{')) {
            try {
                parsedContent = JSON.parse(trimmed);
            }
            catch {
                parsedContent = null;
            }
        }
    }
    else if (rawContent && typeof rawContent === 'object') {
        parsedContent = rawContent;
    }
    const stuUrl = typeof parsedContent?.stuUrl === 'string' ? parsedContent.stuUrl.trim() : '';
    if (stuUrl)
        return stuUrl;
    const itemUrl = typeof item?.url === 'string' ? item.url.trim() : '';
    return itemUrl;
}

/** Extract trimmed deadline display text from nameFour. */
export function extractTaskDeadline(item) {
    if (item?.nameFour == null)
        return '';
    return String(item.nameFour).trim();
}

/** Convert a seconds/ms/date timestamp to numeric epoch milliseconds, or null when missing. */
export function toMillis(ts) {
    if (ts == null || ts === '' || ts === 0)
        return null;
    if (typeof ts === 'number') {
        if (!Number.isFinite(ts) || ts <= 0)
            return null;
        return ts > 1e12 ? ts : ts * 1000;
    }
    if (typeof ts === 'string') {
        const trimmed = ts.trim();
        if (!trimmed)
            return null;
        if (/^\d+$/.test(trimmed)) {
            const num = Number(trimmed);
            if (!Number.isFinite(num) || num <= 0)
                return null;
            return num > 1e12 ? num : num * 1000;
        }
        const parsed = Date.parse(trimmed);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    return null;
}

function parseOptionalInt(value) {
    if (value == null || value === '')
        return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}

/** Parse one activelist item into public output row + non-public sort/filter metadata. */
export function parseActiveTask(item, courseTitle) {
    return {
        row: {
            id: item?.id != null ? String(item.id) : '',
            course: String(courseTitle ?? '').trim(),
            type: mapActiveType(item?.activeType, item),
            title: cleanTaskTitle(item?.nameOne),
            status: mapActiveStatus(item?.status),
            deadline: extractTaskDeadline(item),
            start_time: formatTimestamp(item?.startTime),
            end_time: formatTimestamp(item?.endTime),
            url: extractTaskUrl(item),
        },
        meta: {
            activeType: parseOptionalInt(item?.activeType),
            statusCode: parseOptionalInt(item?.status),
            startMs: toMillis(item?.startTime),
            endMs: toMillis(item?.endTime),
        },
    };
}

/** Select courses to scan based on --course and --all-courses flags. */
export function selectCoursesForTasks(courses, { courseFilter, allCourses = false } = {}) {
    const trimmedFilter = typeof courseFilter === 'string' ? courseFilter.trim() : '';
    const includeEnded = Boolean(allCourses) || trimmedFilter.length > 0;
    const scoped = includeEnded
        ? courses
        : courses.filter(c => Number(c.state ?? 0) === 0);
    const matched = trimmedFilter
        ? scoped.filter(c => c.title.toLowerCase().includes(trimmedFilter.toLowerCase()))
        : scoped;
    if (trimmedFilter && matched.length === 0) {
        throw new CommandExecutionError(
            `未找到匹配「${trimmedFilter}」的课程`,
            '请检查课程名称关键字，或先运行不带 --course 的命令查看当前学期课程。',
        );
    }
    // Deduplicate identical (courseId, classId) scan pairs while preserving distinct classes.
    const seenPairs = new Set();
    const uniqueCourses = [];
    for (const course of matched) {
        if (!course.courseId || !course.classId)
            continue;
        const pairKey = `${course.courseId}:${course.classId}`;
        if (seenPairs.has(pairKey))
            continue;
        seenPairs.add(pairKey);
        uniqueCourses.push(course);
    }
    return uniqueCourses;
}

/** Deduplicate parsed task entries by task id (keeping first occurrence). */
export function dedupeTasks(entries) {
    const seen = new Set();
    const result = [];
    for (const entry of entries) {
        const key = entry?.row?.id ?? entry?.id ?? '';
        if (key) {
            if (seen.has(key))
                continue;
            seen.add(key);
        }
        result.push(entry);
    }
    return result;
}

/** Check whether a parsed task entry matches the --type filter (Chinese label or English alias). */
export function matchesTaskType(entry, typeFilter) {
    if (typeFilter == null)
        return true;
    const query = String(typeFilter).trim().toLowerCase();
    if (!query)
        return true;
    const activeType = entry?.meta?.activeType ?? parseOptionalInt(entry?.activeType);
    const aliasCodes = TYPE_FILTER_ALIASES[query];
    if (aliasCodes && activeType !== null && aliasCodes.includes(activeType)) {
        return true;
    }
    if (/^\d+$/.test(query) && activeType !== null && String(activeType) === query) {
        return true;
    }
    const label = String(entry?.row?.type ?? entry?.type ?? '').toLowerCase();
    return label.includes(query);
}

/** Filter parsed task entries by --status flag. */
export function matchesTaskStatus(entry, statusFilter = 'all') {
    if (!statusFilter || statusFilter === 'all')
        return true;
    const label = entry?.row?.status ?? entry?.status ?? '';
    if (statusFilter === 'ongoing')
        return label === '进行中';
    if (statusFilter === 'finished')
        return label === '已结束';
    if (statusFilter === 'upcoming')
        return label === '未开始';
    return true;
}

function getStatusGroup(entry) {
    const label = entry?.row?.status ?? entry?.status ?? '';
    if (label === '进行中')
        return 0;
    if (label === '未开始')
        return 1;
    if (label === '已结束')
        return 2;
    return 3;
}

function getStartMs(entry) {
    return entry?.meta?.startMs ?? toMillis(entry?.startTime ?? entry?.start_time);
}

function getEndMs(entry) {
    return entry?.meta?.endMs ?? toMillis(entry?.endTime ?? entry?.end_time);
}

/**
 * Sort tasks by status group priority (进行中 -> 未开始 -> 已结束) and within-group time rules:
 * - 进行中: numeric endTime > 0 ascending (soonest deadline first), then no-endTime descending by startTime
 * - 未开始: ascending by startTime (missing startTime last)
 * - 已结束: descending by endTime || startTime (most recent first)
 */
export function sortTasks(entries) {
    return [...entries].sort((a, b) => {
        const groupA = getStatusGroup(a);
        const groupB = getStatusGroup(b);
        if (groupA !== groupB)
            return groupA - groupB;
        const aEnd = getEndMs(a);
        const bEnd = getEndMs(b);
        const aStart = getStartMs(a);
        const bStart = getStartMs(b);
        if (groupA === 0) {
            const aHasEnd = aEnd !== null && aEnd > 0;
            const bHasEnd = bEnd !== null && bEnd > 0;
            if (aHasEnd !== bHasEnd)
                return aHasEnd ? -1 : 1;
            if (aHasEnd && bHasEnd) {
                if (aEnd !== bEnd)
                    return aEnd - bEnd;
                return (bStart ?? -1) - (aStart ?? -1);
            }
            return (bStart ?? -1) - (aStart ?? -1);
        }
        if (groupA === 1) {
            const aHasStart = aStart !== null && aStart > 0;
            const bHasStart = bStart !== null && bStart > 0;
            if (aHasStart !== bHasStart)
                return aHasStart ? -1 : 1;
            if (aHasStart && bHasStart && aStart !== bStart)
                return aStart - bStart;
            return 0;
        }
        const aRecent = aEnd ?? aStart ?? -1;
        const bRecent = bEnd ?? bStart ?? -1;
        return bRecent - aRecent;
    });
}

/** Build mobilelearn activelist API URL for a course. */
export function buildActiveListUrl(course, statusFilter = 'all') {
    const showNotStartedActive = statusFilter === 'upcoming' ? 1 : 0;
    const params = new URLSearchParams({
        fid: '0',
        courseId: String(course.courseId),
        classId: String(course.classId),
        showNotStartedActive: String(showNotStartedActive),
    });
    return `${MOBILELEARN_ORIGIN}/v2/apis/active/student/activelist?${params.toString()}`;
}

async function fetchCoursesStrict(page) {
    const resp = await fetchChaoxingResponse(page, BACKCLAZZ_URL);
    if (isChaoxingAuthResponse(resp)) {
        throw new AuthRequiredError(CHAOXING_AUTH_DOMAIN, '学习通登录已失效，请重新登录');
    }
    if (resp?.error) {
        throw new CommandExecutionError(`获取学习通课程列表失败：${resp.error}`);
    }
    if (!resp?.data || typeof resp.data !== 'object') {
        throw new AuthRequiredError(CHAOXING_AUTH_DOMAIN, '未获取到课程列表，请确认已登录学习通');
    }
    const courses = parseBackclazzCourses(resp.data);
    if (!courses.length) {
        throw new AuthRequiredError(CHAOXING_AUTH_DOMAIN, '未获取到课程列表，请确认已登录学习通');
    }
    return courses;
}

export const tasksCommand = cli({
    site: 'chaoxing',
    name: 'tasks',
    access: 'read',
    description: '学习通课程任务（课堂活动）列表',
    domain: 'mobilelearn.chaoxing.com',
    strategy: Strategy.COOKIE,
    args: [
        { name: 'course', type: 'string', help: '按课程名过滤（模糊匹配，自动包含已结课课程）' },
        {
            name: 'status',
            type: 'string',
            default: 'all',
            choices: ['all', 'ongoing', 'finished', 'upcoming'],
            help: '按状态过滤（默认 all 仅含进行中与已结束；upcoming 拉取未开始任务）',
        },
        {
            name: 'type',
            type: 'string',
            help: '按任务类型过滤（支持中文关键字或英文别名，如 签到/signin、AI实践/实验/practice、测验/quiz、讨论/discuss、分组任务/group、问卷/survey、投票/vote、抢答/rush、选人/pick、评分/rate、通知/notice、签退/signout）',
        },
        { name: 'all-courses', type: 'boolean', default: false, help: '包含已结课课程' },
        { name: 'limit', type: 'int', default: 20, help: '最大返回数量' },
        { name: 'timeout', type: 'int', required: false, default: 90, help: 'Max seconds for the overall command (default: 90)' },
    ],
    columns: ['rank', 'id', 'course', 'type', 'title', 'status', 'deadline', 'start_time', 'end_time', 'url'],
    func: async (page, kwargs) => {
        const limit = parsePositiveLimit(kwargs.limit, 20);
        const statusFilter = validateStatusFilter(kwargs.status ?? 'all');
        const courseFilter = kwargs.course;
        const typeFilter = kwargs.type;
        const allCourses = Boolean(kwargs['all-courses']);

        await initMobileLearnSession(page);

        const courses = await fetchCoursesStrict(page);
        const targetCourses = selectCoursesForTasks(courses, { courseFilter, allCourses });
        if (!targetCourses.length) {
            return [];
        }

        const allEntries = [];
        const courseErrors = [];
        let succeededCourses = 0;

        for (let i = 0; i < targetCourses.length; i++) {
            const course = targetCourses[i];
            const url = buildActiveListUrl(course, statusFilter);
            const resp = await fetchChaoxingResponse(page, url);

            if (isChaoxingAuthResponse(resp)) {
                throw new AuthRequiredError(CHAOXING_AUTH_DOMAIN, '学习通登录已失效，请重新登录');
            }

            const activeList = resp?.data?.data?.activeList;
            if (resp?.ok && resp.data?.result === 1 && Array.isArray(activeList)) {
                succeededCourses++;
                for (const item of activeList) {
                    allEntries.push(parseActiveTask(item, course.title));
                }
            }
            else {
                const reason = resp?.error
                    || resp?.data?.msg
                    || resp?.data?.errorMsg
                    || (resp?.status ? `HTTP ${resp.status}` : '请求失败');
                courseErrors.push(`${course.title || course.courseId}: ${reason}`);
            }

            if (i < targetCourses.length - 1) {
                await sleep(120);
            }
        }

        if (succeededCourses === 0 && courseErrors.length > 0) {
            throw new CommandExecutionError(
                `获取课程任务失败（${courseErrors.length}/${targetCourses.length} 门课程失败）：${courseErrors[0]}`,
            );
        }

        const filtered = dedupeTasks(allEntries)
            .filter(entry => matchesTaskStatus(entry, statusFilter))
            .filter(entry => matchesTaskType(entry, typeFilter));

        const sorted = sortTasks(filtered);

        return sorted.slice(0, limit).map((entry, idx) => ({
            rank: idx + 1,
            id: entry.row.id,
            course: entry.row.course,
            type: entry.row.type,
            title: entry.row.title,
            status: entry.row.status,
            deadline: entry.row.deadline,
            start_time: entry.row.start_time,
            end_time: entry.row.end_time,
            url: entry.row.url,
        }));
    },
});
