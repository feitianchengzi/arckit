import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FeedbackManagementDialog } from './FeedbackManagementDialog'

const { convertToTask, loadProjectTags } = vi.hoisted(() => ({
  convertToTask: vi.fn(),
  loadProjectTags: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/hooks/useFeedbacks', () => ({
  useFeedbackList: () => ({
    data: { feedbacks: [{ id: 42, short_id: 'TEST42', content: '无法提交', triage_status: 'pending' }] },
  }),
  useUpdateFeedback: () => ({}),
  useDeleteFeedback: () => ({}),
}))
vi.mock('@/lib/api/feedbackV2Client', () => ({
  feedbackV2Client: { convertToTask },
  isFeedbackV2ProjectEnabled: () => true,
  isFeedbackV2NotificationsProjectEnabled: () => false,
}))
vi.mock('@/hooks/useProjectWebSocket', () => ({ useProjectWebSocket: vi.fn() }))
vi.mock('@/hooks/useProjects', () => ({ useProjectMembers: () => ({ data: [] }) }))
vi.mock('@/hooks/useOrganizations', () => ({ useOrganizationMembers: () => ({}) }))
vi.mock('@/hooks/useTasks', () => ({ useTaskList: () => ({}), useCreateTask: () => ({}) }))
vi.mock('@/store/tagStore', () => ({ useTagStore: () => ({ loadProjectTags }) }))
vi.mock('@/components/features', () => ({ TagSelector: () => null, PrioritySelector: () => null }))
vi.mock('./FeedbackConversationPanel', () => ({ FeedbackConversationPanel: () => null }))
vi.mock('./FeedbackSubscriptionMenu', () => ({ FeedbackSubscriptionMenu: () => null }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const props = { projectId: '17', open: true, embedded: true, onClose: vi.fn() }

it('explains the project role required to convert or ignore feedback', async () => {
  render(<FeedbackManagementDialog {...props} projectRole="member" />)
  expect(await screen.findByText('流转或忽略反馈请联系项目管理员或所有者')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '流转待办' })).toBeNull()
  expect(screen.queryByRole('button', { name: '忽略' })).toBeNull()
})

it.each([
  [403, 'FEEDBACK_NO_PERMISSION', '需要项目管理员或所有者确认', '需要项目管理员或所有者确认'],
  [401, 'MISSING_JWT_TOKEN', '缺少有效的JWT token', '缺少登录凭证，请重新登录后再试'],
])('explains a %i %s denial without retrying the mutation', async (status, code, message, expected) => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  convertToTask.mockRejectedValueOnce({
    response: { status, data: { code, error: { message } } },
  })
  render(<FeedbackManagementDialog {...props} projectRole="admin" />)
  fireEvent.click(await screen.findByRole('button', { name: '流转待办' }))
  fireEvent.click(await screen.findByRole('button', { name: '创建待办' }))
  expect(await screen.findByText(expected)).toBeInTheDocument()
  expect(convertToTask).toHaveBeenCalledTimes(1)
})
