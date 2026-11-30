# 超星学习通 (Chaoxing)

**Mode**: 🔐 Browser · **Domain**: `mooc2-ans.chaoxing.com` / `mobilelearn.chaoxing.com`

## Commands

| Command | Description |
|---------|-------------|
| `opencli chaoxing assignments` | 学习通作业列表 |
| `opencli chaoxing exams` | 学习通考试列表 |
| `opencli chaoxing tasks` | 学习通课程任务（课堂活动）列表（对应课程内「任务」Tab：签到、AI实践/实验、随堂练习/测验、主题讨论、分组任务、问卷、投票、抢答、选人、评分、通知等） |

## Usage Examples

```bash
# List all assignments
opencli chaoxing assignments --limit 20

# Filter exams by course name
opencli chaoxing exams --course "高等数学"

# Filter exams by status
opencli chaoxing exams --status ongoing

# List ongoing & finished classroom tasks in active courses
opencli chaoxing tasks --limit 20

# Filter tasks by course and type (Chinese keyword or English alias)
opencli chaoxing tasks --course "Java" --type 实验
opencli chaoxing tasks --type signin --all-courses

# Include not-started (upcoming) tasks for a course
opencli chaoxing tasks --status upcoming --course "思想道德"

# JSON output
opencli chaoxing assignments -f json
opencli chaoxing tasks -f json
```

## Options

### `tasks`

| Option | Description |
|--------|-------------|
| `--course` | Filter by course name (fuzzy match; automatically includes ended courses) |
| `--status` | Filter by status: `all` (default, ongoing + finished), `ongoing`, `finished`, `upcoming` (fetches not-started tasks) |
| `--type` | Filter by task type keyword or alias (e.g. `签到`/`signin`, `签退`/`signout`, `AI实践`/`实验`/`practice`, `随堂练习`/`测验`/`quiz`, `讨论`/`discuss`, `分组任务`/`group`, `问卷`/`survey`, `投票`/`vote`, `抢答`/`rush`, `选人`/`pick`, `评分`/`rate`, `通知`/`notice`, `直播`/`live`, `文档`/`doc`, `阅读`/`read`) |
| `--all-courses` | Include ended courses (`false` by default) |
| `--limit` | Max number of results (default: `20`; must be a positive integer) |
| `--timeout` | Max seconds for the overall command (default: `90`) |

### `assignments`

| Option | Description |
|--------|-------------|
| `--course` | Filter by course name (fuzzy match) |
| `--status` | Filter by status: `all` (default), `pending`, `submitted`, `graded` |
| `--limit` | Max number of results (default: `20`) |
| `--timeout` | Max seconds for the overall command (default: `90`) |

### `exams`

| Option | Description |
|--------|-------------|
| `--course` | Filter by course name (fuzzy match) |
| `--status` | Filter by status: `all` (default), `upcoming`, `ongoing`, `finished` |
| `--limit` | Max number of results (default: `20`) |
| `--timeout` | Max seconds for the overall command (default: `90`) |

## Output

### `tasks`

| Column | Type | Notes |
|--------|------|-------|
| `rank` | int | 1-based row index after sorting (`进行中` → `未开始` → `已结束`) and filtering |
| `id` | string | Activity ID (`activeId`), deduplicated across multi-class courses |
| `course` | string | Course name |
| `type` | string | Activity type label (e.g. `签到`, `AI实践`, `随堂练习`, `主题讨论`, `分组任务`, `问卷`, `投票`, `抢答`, `选人`, `评分`, `通知`) |
| `title` | string | Cleaned task title (`nameOne` with control characters removed) |
| `status` | string | `未开始` / `进行中` / `已结束` |
| `deadline` | string | Remaining time or deadline display text (`nameFour`, empty if not set) |
| `start_time` | string | Formatted start time (`YYYY-MM-DD HH:mm`, empty if not set) |
| `end_time` | string | Formatted end time (`YYYY-MM-DD HH:mm`, empty if not set) |
| `url` | string | Student activity URL (`content.stuUrl` or `item.url`, empty when not exposed by the API) |

## Prerequisites

- Chrome running and **logged into** Chaoxing (`mooc2-ans.chaoxing.com` / `mobilelearn.chaoxing.com`)
- [Browser Bridge extension](/guide/browser-bridge) installed
