# 任务相关接口

基础路径：`/workshop/v1/user/tasks`  
认证：JWT；中间件 `ExtractUserID` 已注入当前用户 ID  
权限：必须是项目成员；如果任务状态为 `in_progress`（执行中），只有执行者和管理员/所有者可以修改/删除；如果任务状态不是 `in_progress`，任何项目成员都可以修改/删除

---

## 通用说明

### 任务状态

- `pending` - 待处理
- `in_progress` - 进行中
- `pending_review` - 待评审（默认）
- `completed` - 已完成
- `accepted` - 已验收
- `cancelled` - 已取消
- `blocked` - 已阻塞

### 权限规则

- 如果任务状态为 `in_progress`（执行中），只有执行者和管理员/所有者可以修改/删除，其他人不允许修改/删除
- 如果任务状态不是 `in_progress`，任何项目成员都可以修改/删除

---

## 1. 创建任务

**接口**: `POST /workshop/v1/user/tasks`

**认证级别**: `user`（需要JWT认证）

**权限要求**: 用户必须是项目成员

**请求示例**:

**测试环境**:
```bash
curl -X POST "http://localhost:8081/workshop/v1/user/tasks" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": 1,
    "content": "完成任务设计",
    "state": "pending_review",
    "executor_id": 2,
    "priority": 0,
    "tags": "重要,紧急"
  }'
```

**生产环境**:
```bash
curl -X POST "https://api.feitianchengzi.com/workshop/v1/user/tasks" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": 1,
    "content": "完成任务设计",
    "state": "pending_review",
    "executor_id": 2,
    "priority": 0,
    "tags": "重要,紧急"
  }'
```

**请求字段说明**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| project_id | uint | 是 | 项目ID |
| content | string | 是 | 任务内容 |
| state | string | 否 | 任务状态，默认为 "pending_review" |
| father_id | uint | 否 | 父任务ID，用于创建子任务 |
| executor_id | uint | 否 | 执行者用户ID（必须是项目成员） |
| priority | int | 否 | 优先级（可选，0为最高，数值越大优先级越低） |
| tags | string | 否 | 标签（可选，用逗号分割） |

**响应示例** (`201 Created`):
```json
{
  "code": "OK",
  "data": {
    "id": 1,
    "project_id": 1,
    "father_id": null,
    "content": "完成任务设计",
    "state": "pending_review",
    "creator_id": 10,
    "executor_id": 2,
    "priority": 0,
    "tags": "重要,紧急",
    "created_at": "2024-01-01T12:00:00Z",
    "updated_at": "2024-01-01T12:00:00Z",
    "completion_at": null
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| id | uint | 任务ID |
| project_id | uint | 项目ID |
| father_id | uint | 父任务ID（可为null） |
| content | string | 任务内容 |
| state | string | 任务状态 |
| creator_id | uint | 创建者用户ID |
| executor_id | uint | 执行者用户ID（可为null） |
| priority | int | 优先级（可为null） |
| tags | string | 标签（可为null） |
| created_at | string | 创建时间（ISO 8601格式） |
| updated_at | string | 更新时间（ISO 8601格式） |
| completion_at | string | 完成时间（ISO 8601格式，可为null） |

**特殊说明**:
- 使用事务处理，保证数据一致性

**错误响应**:

**400 Bad Request** - 请求参数错误:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "请求参数错误: ...",
    "details": null
  }
}
```

**400 Bad Request** - 无效状态:
```json
{
  "code": "TASK_INVALID_STATE",
  "error": {
    "message": "无效的任务状态",
    "details": null
  }
}
```

**403 Forbidden**:
```json
{
  "code": "TASK_NOT_MEMBER",
  "error": {
    "message": "您不是该项目的成员，无法创建任务",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_PARENT_NOT_FOUND",
  "error": {
    "message": "父任务不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_CREATE_FAILED",
  "error": {
    "message": "创建任务失败: ...",
    "details": null
  }
}
```

---

### 定时计划派发

`POST /workshop/v1/user/tasks/scheduled` 接收 `project_id`、`content` 和 64 位小写十六进制的 `request_id`，用于一次计划运行。服务端校验项目成员资格，并为当前用户创建待评审的主待办。

首次创建返回 201，并产生一条创建事件。同一用户以同一标识和相同请求重试时，返回原待办及其当前状态，HTTP 状态为 200。复用标识提交不同参数时返回 409；原待办已删除或不再可定位时返回 404。该标识与创建回执在同一数据库事务内保存。

## 2. 更新任务

**接口**: `PUT /workshop/v1/user/tasks/:id`

**认证级别**: `user`（需要JWT认证）

**权限规则**:
- 如果任务状态为 `in_progress`（执行中），只有执行者和管理员/所有者可以修改，其他人不允许修改
- 如果任务状态不是 `in_progress`，任何项目成员都可以修改

定时任务写回可附带 `expected` 对象，包含原 `project_id`、`state` 和 `content`。事务仅在这些值仍匹配且调用者仍是执行人时更新待办。条件不再成立时返回 409，调用方应重新读取远端状态，判断此前写入是否已经生效。

普通正文和优先级编辑可在上述三个原值之外传入 `expected.mode = "brief"`，沿用项目成员编辑权限。修改优先级时还需传入原 `expected.priority`，未设置时传 `null`。原值冲突返回 409。此模式不能同时变更状态、执行人、父任务或标签。

**路径参数**:

| 参数 | 类型 | 说明 |
|------|------|------|
| id | uint | 任务ID |

**请求示例**:

**测试环境**:
```bash
TASK_ID=1

curl -X PUT "http://localhost:8081/workshop/v1/user/tasks/$TASK_ID" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice" \
  -H "Content-Type: application/json" \
  -d '{
    "content": "更新后的任务内容",
    "state": "in_progress",
    "executor_id": 3,
    "priority": 0,
    "tags": "重要,紧急"
  }'
```

**生产环境**:
```bash
TASK_ID=1

curl -X PUT "https://api.feitianchengzi.com/workshop/v1/user/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "content": "更新后的任务内容",
    "state": "in_progress",
    "executor_id": 3,
    "priority": 0,
    "tags": "重要,紧急"
  }'
```

**请求字段说明**（所有字段均为可选，但至少提供一个）:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| content | string | 否 | 任务内容 |
| state | string | 否 | 任务状态 |
| executor_id | uint | 否 | 执行者用户ID（必须是项目成员；显式传null清空，不传则不更新） |
| father_id | uint | 否 | 父任务ID（显式传 null 清空，不传不更新） |
| priority | int | 否 | 优先级（0为最高；显式传 `null` 清空，不传则不更新） |
| tags | string | 否 | 标签（可选，用逗号分割） |

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "id": 1,
    "project_id": 1,
    "father_id": null,
    "content": "更新后的任务内容",
    "state": "in_progress",
    "creator_id": 10,
    "executor_id": 3,
    "priority": 0,
    "tags": "重要,紧急",
    "created_at": "2024-01-01T12:00:00Z",
    "updated_at": "2024-01-01T12:01:00Z",
    "completion_at": null
  }
}
```

**响应字段说明**: 同创建任务接口

**特殊说明**:
- `executor_id` 显式传 `null` 表示清空执行者；不传则保持不变
- `father_id` 显式传 `null` 表示清空父任务；不传则保持不变
- `priority` 显式传 `null` 表示清空优先级；不传则保持不变
- 当状态变为 `completed` 时，自动设置完成时间
- 当状态从 `completed` 变为其他状态时，自动清除完成时间
- 父任务必须属于同一项目
- 任务不能成为自己的父任务
- 防止循环引用：系统会检查父任务链，确保不会形成循环（最多 20 层）

**错误响应**:

**400 Bad Request** - 请求参数错误:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "请求参数错误: ...",
    "details": null
  }
}
```

**400 Bad Request** - 无效状态:
```json
{
  "code": "TASK_INVALID_STATE",
  "error": {
    "message": "无效的任务状态",
    "details": null
  }
}
```

**403 Forbidden** - 无权限:
```json
{
  "code": "TASK_NO_PERMISSION",
  "error": {
    "message": "您没有权限修改此任务",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_NOT_FOUND",
  "error": {
    "message": "任务不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_UPDATE_FAILED",
  "error": {
    "message": "更新任务失败: ...",
    "details": null
  }
}
```

---

## 3. 查询任务列表

**接口**: `GET /workshop/v1/user/tasks?project_id=1`

**认证级别**: `user`（需要JWT认证）

**权限要求**: 用户必须是项目成员

**查询参数**:

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| project_id | uint | 是 | 项目ID |
| updated_after | string | 否 | 最后更新时间（UTC字符串格式，ISO 8601），如果提供此参数，只返回在此时间之后更新的任务 |
| state | string | 否 | 任务状态过滤（可多选，重复参数或逗号分隔） |
| creator_id | uint | 否 | 创建者ID过滤（可多选，重复参数或逗号分隔） |
| executor_id | uint | 否 | 执行者ID过滤（可多选，重复参数或逗号分隔） |
| tags | string | 否 | 标签过滤（可多选，匹配任一标签） |
| priority | int | 否 | 优先级过滤（可多选，重复参数或逗号分隔） |
| start_time | string | 否 | 创建时间开始（UTC字符串格式，ISO 8601） |
| end_time | string | 否 | 创建时间结束（UTC字符串格式，ISO 8601） |
| search_key | string | 否 | 关键字搜索（任务内容模糊匹配） |
| father_id | uint | 否 | 父任务ID过滤。不提供：查询所有任务；为0：查询所有父任务ID为空的任务（顶级任务）；其他值：查询指定父任务ID的子任务 |
| include_deleted | bool | 否 | 是否包含已删除的记录（默认false） |
| page | int | 否 | 页码（默认1） |
| page_size | int | 否 | 每页条数（默认50，最大200） |

**请求示例**:

**测试环境**:
```bash
PROJECT_ID=1

curl -X GET "http://localhost:8081/workshop/v1/user/tasks?project_id=$PROJECT_ID" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
PROJECT_ID=1

curl -X GET "https://api.feitianchengzi.com/workshop/v1/user/tasks?project_id=$PROJECT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "tasks": [
      {
        "id": 1,
        "project_id": 1,
        "father_id": null,
        "content": "完成任务设计",
        "state": "pending_review",
        "creator_id": 10,
        "executor_id": 2,
        "priority": 0,
        "tags": "重要,紧急",
        "created_at": "2024-01-01T12:00:00Z",
        "updated_at": "2024-01-01T12:00:00Z",
        "completion_at": null,
        "deleted_at": null
      },
      {
        "id": 2,
        "project_id": 1,
        "father_id": 1,
        "content": "子任务：设计数据库",
        "state": "in_progress",
        "creator_id": 10,
        "executor_id": null,
        "priority": 1,
        "tags": "数据库,设计",
        "created_at": "2024-01-01T12:05:00Z",
        "updated_at": "2024-01-01T12:10:00Z",
        "completion_at": null,
        "deleted_at": null
      }
    ],
    "total": 2
  },
  "meta": {
    "page": 1,
    "page_size": 50,
    "total": 2
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| tasks | array | 任务列表 |
| total | int64 | 任务总数 |

**分页元数据字段说明（meta）**:

| 字段 | 类型 | 说明 |
|------|------|------|
| page | int | 当前页码 |
| page_size | int | 每页条数 |
| total | int | 总记录数 |

**特殊说明**:
- 如果提供了 `updated_after` 参数，将只返回 `updated_at` 晚于指定时间的任务
- `updated_after` 参数必须是有效的 UTC 时间字符串（ISO 8601 格式），例如：`2024-01-01T12:00:00Z`
- `start_time` / `end_time` 过滤任务创建时间（`created_at`）；当两者同时提供时，只返回处于该时间段内的任务
- `state` / `creator_id` / `executor_id` / `tags` / `priority` 支持多选（重复参数或逗号分隔）
- `state` / `creator_id` / `executor_id` / `tags` / `priority` 若不传、传空值（如 `state=`）、或传空数组（如 `state=[]` / `state=[ ]`），视为不参与过滤
- `search_key` 仅对任务内容进行模糊匹配
- `father_id` 参数的使用方式：
  - 不提供：查询所有任务
  - 为0：查询所有父任务ID为空的任务（顶级任务）
  - 其他值：查询指定父任务ID的子任务，例如：`?father_id=5`
- `include_deleted` 参数用于查询包含已删除（软删除）的任务
- 当 `include_deleted=true` 时，响应中的 `deleted_at` 字段会显示删除时间（如果任务已删除）
- 默认情况下（`include_deleted=false`），只返回未删除的任务
- 多个查询参数可以组合使用，例如：`?project_id=1&state=pending&state=completed&creator_id=10&start_time=2024-01-01T00:00:00Z&end_time=2024-01-31T23:59:59Z`
- 接口强制分页：未传 `page` / `page_size` 时，使用默认值 `page=1`、`page_size=50`

**查询包含已删除的任务**:

**测试环境**:
```bash
curl -X GET "http://localhost:8081/workshop/v1/user/tasks?project_id=$PROJECT_ID&include_deleted=true" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
curl -X GET "https://api.feitianchengzi.com/workshop/v1/user/tasks?project_id=$PROJECT_ID&include_deleted=true" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**错误响应**:

**400 Bad Request** - 项目ID为空:
```json
{
  "code": "PROJECT_ID_EMPTY",
  "error": {
    "message": "项目ID不能为空",
    "details": null
  }
}
```

**403 Forbidden**:
```json
{
  "code": "TASK_NOT_MEMBER",
  "error": {
    "message": "您不是该项目的成员，无法查看任务",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_QUERY_FAILED",
  "error": {
    "message": "查询任务失败: ...",
    "details": null
  }
}
```

---

## 4. 查询任务层级

**接口**: `GET /workshop/v1/user/tasks/tree?project_id=1&start_time=2024-01-01T00:00:00Z&end_time=2024-01-31T23:59:59Z`

**认证级别**: `user`（需要JWT认证）

**权限要求**: 用户必须是项目成员

**描述**: 查询指定创建时间范围内命中过滤条件的任务，并围绕命中任务补全其所在一脉的父子层级结构。该接口要求必须提供时间范围，且 `start_time` 与 `end_time` 的间隔不能超过 100 天。

**查询参数**:

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| project_id | uint | 是 | 项目ID |
| start_time | string | 是 | 创建时间开始（UTC字符串格式，ISO 8601） |
| end_time | string | 是 | 创建时间结束（UTC字符串格式，ISO 8601），与 `start_time` 间隔不能超过100天 |
| updated_after | string | 否 | 最后更新时间（UTC字符串格式，ISO 8601），如果提供此参数，只返回在此时间之后更新的任务 |
| state | string | 否 | 任务状态过滤（可多选，重复参数或逗号分隔） |
| creator_id | uint | 否 | 创建者ID过滤（可多选，重复参数或逗号分隔） |
| executor_id | uint | 否 | 执行者ID过滤（可多选，重复参数或逗号分隔） |
| tags | string | 否 | 标签过滤（可多选，匹配任一标签） |
| priority | int | 否 | 优先级过滤（可多选，重复参数或逗号分隔） |
| search_key | string | 否 | 关键字搜索（任务内容模糊匹配） |
| father_id | uint | 否 | 父任务ID过滤。不提供：查询所有任务；为0：查询所有父任务ID为空的任务（顶级任务）；其他值：查询指定父任务ID的子任务 |
| include_deleted | bool | 否 | 是否包含已删除的记录（默认false） |

**请求示例**:

**测试环境**:
```bash
PROJECT_ID=1

curl -X GET "http://localhost:8081/workshop/v1/user/tasks/tree?project_id=$PROJECT_ID&start_time=2024-01-01T00:00:00Z&end_time=2024-01-31T23:59:59Z" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
PROJECT_ID=1

curl -X GET "https://api.feitianchengzi.com/workshop/v1/user/tasks/tree?project_id=$PROJECT_ID&start_time=2024-01-01T00:00:00Z&end_time=2024-01-31T23:59:59Z" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "tasks": [
      {
        "id": 1,
        "project_id": 1,
        "father_id": null,
        "content": "完成任务设计",
        "state": "pending_review",
        "creator_id": 10,
        "executor_id": 2,
        "priority": 0,
        "tags": "重要,紧急",
        "created_at": "2024-01-01T12:00:00Z",
        "updated_at": "2024-01-01T12:00:00Z",
        "completion_at": null,
        "deleted_at": null,
        "children": [
          {
            "id": 2,
            "project_id": 1,
            "father_id": 1,
            "content": "子任务：设计数据库",
            "state": "in_progress",
            "creator_id": 10,
            "executor_id": null,
            "priority": 1,
            "tags": "数据库,设计",
            "created_at": "2024-01-01T12:05:00Z",
            "updated_at": "2024-01-01T12:10:00Z",
            "completion_at": null,
            "deleted_at": null,
            "children": []
          }
        ]
      }
    ],
    "total": 2
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| tasks | array | 顶层任务列表。每个任务包含 `children` 子任务数组 |
| total | int64 | 匹配过滤条件的任务总数 |

**特殊说明**:
- `start_time` / `end_time` 必须同时提供，并按任务创建时间（`created_at`）过滤
- `start_time` 与 `end_time` 的间隔不能超过 100 天
- 其他过滤参数与 `GET /workshop/v1/user/tasks` 一致
- 该接口不分页，避免父子任务在分页后被拆散
- 过滤条件只用于确定命中任务；返回结构会补全每个命中任务的全部上游父链和全部下游子树
- 补全出来的父节点、子节点不受时间范围和其他过滤参数限制，不计入 `total`
- `total` 表示匹配过滤条件的任务总数，不表示返回树中的全部节点数
- 多个命中任务的一脉结果会合并去重后按 `father_id` 组装层级；只有命中任务会触发下游子树补全，单纯作为上游补全出现的节点不会额外展开其他兄弟分支

**错误响应**:

**400 Bad Request** - 缺少时间范围:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "必须提供 start_time 和 end_time 时间范围",
    "details": null
  }
}
```

**400 Bad Request** - 时间范围超过100天:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "start_time 和 end_time 的间隔不能超过100天",
    "details": null
  }
}
```

**403 Forbidden**:
```json
{
  "code": "TASK_NOT_MEMBER",
  "error": {
    "message": "您不是该项目的成员，无法查看任务",
    "details": null
  }
}
```

---

## 5. 删除任务

**接口**: `DELETE /workshop/v1/user/tasks/:id`

**认证级别**: `user`（需要JWT认证）

**权限规则**:
- 如果任务状态为 `in_progress`（执行中），只有执行者和管理员/所有者可以删除，其他人不允许删除
- 如果任务状态不是 `in_progress`，任何项目成员都可以删除

**路径参数**:

| 参数 | 类型 | 说明 |
|------|------|------|
| id | uint | 任务ID |

**描述**: 删除单个任务（软删除），删除任务时会级联删除关联的附件。

**请求示例**:

**测试环境**:
```bash
TASK_ID=1

curl -X DELETE "http://localhost:8081/workshop/v1/user/tasks/$TASK_ID" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
TASK_ID=1

curl -X DELETE "https://api.feitianchengzi.com/workshop/v1/user/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "task_id": 1,
    "deleted_at": "2024-01-01T12:20:00Z"
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| task_id | uint | 已删除的任务ID |
| deleted_at | string | 删除时间（ISO 8601格式） |

**特殊说明**:
- 删除操作为软删除，任务记录不会从数据库中物理删除
- 删除任务时会级联删除关联的附件（软删除）
- 使用 `include_deleted=true` 参数查询任务列表时，可以查看已删除的任务

**错误响应**:

**400 Bad Request**:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "任务ID不能为空",
    "details": null
  }
}
```

**403 Forbidden** - 无权限:
```json
{
  "code": "TASK_NO_PERMISSION",
  "error": {
    "message": "您没有权限删除此任务",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_NOT_FOUND",
  "error": {
    "message": "任务不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_DELETE_FAILED",
  "error": {
    "message": "删除任务失败: ...",
    "details": null
  }
}
```

---

## 6. 创建任务附件

**接口**: `POST /workshop/v1/user/tasks/attachments`

**认证级别**: `user`（需要JWT认证）

**权限要求**: 与任务修改权限相同（如果任务状态为 `in_progress`，只有执行者和管理员/所有者可以添加附件；如果任务状态不是 `in_progress`，任何项目成员都可以添加附件）

**请求示例**:

**测试环境**:
```bash
curl -X POST "http://localhost:8081/workshop/v1/user/tasks/attachments" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice" \
  -H "Content-Type: application/json" \
  -d '{
    "task_id": 1,
    "type": "text",
    "content": "这是文本附件内容"
  }'
```

**生产环境**:
```bash
curl -X POST "https://api.feitianchengzi.com/workshop/v1/user/tasks/attachments" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "task_id": 1,
    "type": "text",
    "content": "这是文本附件内容"
  }'
```

**请求字段说明**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| task_id | uint | 是 | 任务ID |
| type | string | 是 | 附件类型：`text`（文本）、`file`（文件URL）、`url`（URL链接） |
| content | string | 是 | 内容：文本内容或URL |

**响应示例** (`201 Created`):
```json
{
  "code": "OK",
  "data": {
    "id": 1,
    "task_id": 1,
    "creator_id": 10,
    "type": "text",
    "content": "这是文本附件内容",
    "created_at": "2024-01-01T12:00:00Z",
    "updated_at": "2024-01-01T12:00:00Z"
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| id | uint | 附件ID |
| task_id | uint | 任务ID |
| creator_id | uint | 创建者用户ID |
| type | string | 附件类型 |
| content | string | 内容 |
| created_at | string | 创建时间（ISO 8601格式） |
| updated_at | string | 更新时间（ISO 8601格式） |

**附件类型说明**:
- `text`: 文本类型，`content` 字段存储文本内容
- `file`: 文件类型，`content` 字段存储文件URL（string）
- `url`: URL类型，`content` 字段存储URL链接（string）

**错误响应**:

**400 Bad Request** - 请求参数错误:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "请求参数错误: ...",
    "details": null
  }
}
```

**400 Bad Request** - 无效附件类型:
```json
{
  "code": "TASK_ATTACHMENT_INVALID_TYPE",
  "error": {
    "message": "无效的附件类型，支持的类型：text/file/url",
    "details": null
  }
}
```

**403 Forbidden** - 无权限:
```json
{
  "code": "TASK_NO_PERMISSION",
  "error": {
    "message": "您没有权限为此任务添加附件",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_NOT_FOUND",
  "error": {
    "message": "任务不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_ATTACHMENT_CREATE_FAILED",
  "error": {
    "message": "创建附件失败: ...",
    "details": null
  }
}
```

---

## 7. 查询任务附件列表

**接口**: `GET /workshop/v1/user/tasks/attachments?task_id=1`

**认证级别**: `user`（需要JWT认证）

**权限要求**: 用户必须是项目成员

**查询参数**:

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| task_id | uint | 是 | 任务ID |
| include_deleted | bool | 否 | 是否包含已删除的记录（默认false） |
| page | int | 否 | 页码（默认1） |
| page_size | int | 否 | 每页条数（默认50，最大200） |

**请求示例**:

**测试环境**:
```bash
TASK_ID=1

curl -X GET "http://localhost:8081/workshop/v1/user/tasks/attachments?task_id=$TASK_ID" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
TASK_ID=1

curl -X GET "https://api.feitianchengzi.com/workshop/v1/user/tasks/attachments?task_id=$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "attachments": [
      {
        "id": 1,
        "task_id": 1,
        "creator_id": 10,
        "type": "text",
        "content": "这是文本附件内容",
        "created_at": "2024-01-01T12:00:00Z",
        "updated_at": "2024-01-01T12:00:00Z",
        "deleted_at": null
      },
      {
        "id": 2,
        "task_id": 1,
        "creator_id": 10,
        "type": "file",
        "content": "https://example.com/files/document.pdf",
        "created_at": "2024-01-01T12:05:00Z",
        "updated_at": "2024-01-01T12:05:00Z",
        "deleted_at": null
      }
    ],
    "total": 2
  },
  "meta": {
    "page": 1,
    "page_size": 50,
    "total": 2
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| attachments | array | 附件列表 |
| total | int64 | 附件总数 |

**分页元数据字段说明（meta）**:

| 字段 | 类型 | 说明 |
|------|------|------|
| page | int | 当前页码 |
| page_size | int | 每页条数 |
| total | int | 总记录数 |

**分页说明**:
- 接口强制分页：未传 `page` / `page_size` 时，使用默认值 `page=1`、`page_size=50`

**查询包含已删除的附件**:

**测试环境**:
```bash
curl -X GET "http://localhost:8081/workshop/v1/user/tasks/attachments?task_id=$TASK_ID&include_deleted=true" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
curl -X GET "https://api.feitianchengzi.com/workshop/v1/user/tasks/attachments?task_id=$TASK_ID&include_deleted=true" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**错误响应**:

**400 Bad Request**:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "参数绑定失败: ...",
    "details": null
  }
}
```

**403 Forbidden**:
```json
{
  "code": "TASK_NOT_MEMBER",
  "error": {
    "message": "您不是该项目的成员，无法查看附件",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_NOT_FOUND",
  "error": {
    "message": "任务不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_ATTACHMENT_QUERY_FAILED",
  "error": {
    "message": "查询附件失败: ...",
    "details": null
  }
}
```

---

## 8. 更新任务附件

**接口**: `PUT /workshop/v1/user/tasks/attachments/:id`

**认证级别**: `user`（需要JWT认证）

**权限规则**: 只有创建者可以修改附件（附件类型不可更新，只能更新内容）

**路径参数**:

| 参数 | 类型 | 说明 |
|------|------|------|
| id | uint | 附件ID |

**请求示例**:

**测试环境**:
```bash
ATTACHMENT_ID=1

curl -X PUT "http://localhost:8081/workshop/v1/user/tasks/attachments/$ATTACHMENT_ID" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice" \
  -H "Content-Type: application/json" \
  -d '{
    "content": "更新后的内容"
  }'
```

**生产环境**:
```bash
ATTACHMENT_ID=1

curl -X PUT "https://api.feitianchengzi.com/workshop/v1/user/tasks/attachments/$ATTACHMENT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "content": "更新后的内容"
  }'
```

**请求字段说明**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| content | string | 否 | 内容（附件类型不可更新） |

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "id": 1,
    "task_id": 1,
    "creator_id": 10,
    "type": "text",
    "content": "更新后的内容",
    "created_at": "2024-01-01T12:00:00Z",
    "updated_at": "2024-01-01T12:15:00Z"
  }
}
```

**响应字段说明**: 同创建附件接口

**特殊说明**:
- 附件类型（`type`）创建后不可更新，只能更新内容（`content`）
- 只有附件的创建者可以修改附件

**错误响应**:

**400 Bad Request** - 请求参数错误:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "请求参数错误: ...",
    "details": null
  }
}
```

**400 Bad Request** - 没有需要更新的字段:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "没有需要更新的字段",
    "details": null
  }
}
```

**403 Forbidden** - 无权限:
```json
{
  "code": "TASK_NO_PERMISSION",
  "error": {
    "message": "只有创建者可以修改此附件",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_ATTACHMENT_NOT_FOUND",
  "error": {
    "message": "附件不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_ATTACHMENT_UPDATE_FAILED",
  "error": {
    "message": "更新附件失败: ...",
    "details": null
  }
}
```

---

## 9. 删除任务附件

**接口**: `DELETE /workshop/v1/user/tasks/attachments/:id`

**认证级别**: `user`（需要JWT认证）

**权限规则**:
- 创建者可以删除自己创建的附件
- 项目的管理员（admin）和所有者（owner）可以删除项目内任何附件

**路径参数**:

| 参数 | 类型 | 说明 |
|------|------|------|
| id | uint | 附件ID |

**请求示例**:

**测试环境**:
```bash
ATTACHMENT_ID=1

curl -X DELETE "http://localhost:8081/workshop/v1/user/tasks/attachments/$ATTACHMENT_ID" \
  -H "X-User-ID: 11111111-1111-1111-1111-111111111111" \
  -H "X-User-Username: alice"
```

**生产环境**:
```bash
ATTACHMENT_ID=1

curl -X DELETE "https://api.feitianchengzi.com/workshop/v1/user/tasks/attachments/$ATTACHMENT_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

**响应示例** (`200 OK`):
```json
{
  "code": "OK",
  "data": {
    "id": 1,
    "deleted_at": "2024-01-01T12:20:00Z"
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| id | uint | 附件ID |
| deleted_at | string | 删除时间（ISO 8601格式） |

**特殊说明**:
- 删除操作为软删除，附件记录不会从数据库中物理删除
- 使用 `include_deleted=true` 参数查询附件列表时，可以查看已删除的附件

**错误响应**:

**400 Bad Request**:
```json
{
  "code": "BAD_REQUEST",
  "error": {
    "message": "附件ID不能为空",
    "details": null
  }
}
```

**403 Forbidden** - 无权限:
```json
{
  "code": "TASK_NO_PERMISSION",
  "error": {
    "message": "只有创建者、项目管理员或所有者可以删除此附件",
    "details": null
  }
}
```

**404 Not Found**:
```json
{
  "code": "TASK_ATTACHMENT_NOT_FOUND",
  "error": {
    "message": "附件不存在",
    "details": null
  }
}
```

**500 Internal Server Error**:
```json
{
  "code": "TASK_ATTACHMENT_DELETE_FAILED",
  "error": {
    "message": "删除附件失败: ...",
    "details": null
  }
}
```
