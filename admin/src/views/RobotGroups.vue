<template>
  <div class="robot-groups-container">
    <div class="page-header">
      <div>
        <h2 class="page-title">机器人分组</h2>
        <p class="page-desc">按企微组织划分用户组，每组分配对应机器人。仅本组成员可使用该机器人；与套餐、角色权限互不影响。</p>
      </div>
      <el-button type="primary" :icon="Plus" @click="openCreate">新建分组</el-button>
    </div>

    <!-- 分组卡片列表 -->
    <el-row :gutter="16" v-loading="loading">
      <el-col v-if="groups.length === 0 && !loading" :span="24">
        <el-empty description="暂无机器人分组，点击右上角新建" />
      </el-col>

      <el-col v-for="g in groups" :key="g.id" :xs="24" :sm="12" :lg="8" style="margin-bottom: 16px;">
        <el-card shadow="hover" class="group-card">
          <template #header>
            <div class="card-header">
              <span class="group-name">{{ g.name }}</span>
              <div class="card-actions">
                <el-button link type="primary" size="small" @click="openEdit(g)">编辑</el-button>
                <el-popconfirm title="确定删除该分组？（不会删除机器人）" @confirm="handleDelete(g)">
                  <template #reference>
                    <el-button link type="danger" size="small">删除</el-button>
                  </template>
                </el-popconfirm>
              </div>
            </div>
          </template>

          <div class="card-body">
            <div class="meta-row" v-if="g.note">
              <span class="meta-label">对应企微：</span>
              <span class="meta-value">{{ g.note }}</span>
            </div>

            <div class="meta-row">
              <span class="meta-label">绑定机器人：</span>
              <template v-if="g.bot">
                <el-tag :type="g.bot.status === 'active' ? 'success' : 'danger'" size="small">
                  {{ g.bot.label || g.bot.botIdMasked }}
                </el-tag>
                <span v-if="g.bot.shared" class="tag-hint">（全站共享）</span>
              </template>
              <el-tag v-else type="info" size="small">未分配</el-tag>
            </div>

            <div class="meta-row">
              <span class="meta-label">成员数：</span>
              <span class="meta-value"><strong>{{ g.memberCount }}</strong> 人</span>
            </div>

            <div class="members-preview" v-if="g.members && g.members.length">
              <el-tag
                v-for="m in g.members.slice(0, 8)"
                :key="m.id"
                size="small"
                type="info"
                effect="plain"
                class="member-tag"
              >
                {{ m.nickname || m.username }}
              </el-tag>
              <span v-if="g.members.length > 8" class="more-hint">等 {{ g.members.length }} 人</span>
            </div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- 新建/编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑机器人分组' : '新建机器人分组'"
      width="560px"
      destroy-on-close
    >
      <el-form :model="form" label-width="100px" label-position="left">
        <el-form-item label="分组名称" required>
          <el-input v-model="form.name" placeholder="如：维也纳郑州店、XX酒店管理公司" />
        </el-form-item>

        <el-form-item label="对应企微">
          <el-input v-model="form.note" placeholder="备注对应哪个企业微信组织，如：维也纳郑州企微" />
        </el-form-item>

        <el-form-item label="分配机器人">
          <el-select v-model="form.botId" placeholder="选择一台专属机器人（可留空后续分配）" clearable style="width: 100%;">
            <el-option
              v-for="b in availableBots"
              :key="b.id"
              :label="`${b.label || b.botIdMasked}${b.status === 'active' ? '' : '（未连接）'}`"
              :value="b.id"
            />
          </el-select>
          <div class="form-hint">一机器人只归一组。被其他组占用的机器人不会出现在选项中。</div>
        </el-form-item>

        <el-form-item label="组成员">
          <el-select
            v-model="form.userIds"
            multiple
            filterable
            placeholder="搜索并勾选属于该企微组织的用户"
            style="width: 100%;"
          >
            <el-option
              v-for="u in allUsers"
              :key="u.id"
              :label="`${u.nickname || u.username} (${u.username})`"
              :value="u.id"
            />
          </el-select>
          <div class="form-hint">仅本组成员可在「群通知」页使用该组的机器人。与套餐计费无关。</div>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { Plus } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import {
  getRobotGroups,
  createRobotGroup,
  updateRobotGroup,
  deleteRobotGroup,
  getUsers,
} from '../api/admin'

const loading = ref(false)
const saving = ref(false)
const groups = ref([])
const unassignedBots = ref([])
const allUsers = ref([])

const dialogVisible = ref(false)
const editingId = ref(null)
const form = reactive({
  name: '',
  note: '',
  botId: null,
  userIds: [],
})

// 当前编辑组正在绑定的机器人(换绑时仍允许选当前这个)
const currentGroupBot = ref(null)

const availableBots = computed(() => {
  const list = [...unassignedBots.value]
  if (currentGroupBot.value && !list.some((b) => b.id === currentGroupBot.value.id)) {
    list.unshift(currentGroupBot.value)
  }
  return list
})

async function loadData() {
  loading.value = true
  try {
    const [groupsRes, usersRes] = await Promise.all([
      getRobotGroups(),
      getUsers({ limit: 100 }),
    ])
    groups.value = groupsRes?.groups || []
    unassignedBots.value = groupsRes?.unassignedBots || []
    allUsers.value = usersRes?.users || []
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '加载失败')
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editingId.value = null
  currentGroupBot.value = null
  Object.assign(form, { name: '', note: '', botId: null, userIds: [] })
  dialogVisible.value = true
}

function openEdit(g) {
  editingId.value = g.id
  currentGroupBot.value = g.bot || null
  Object.assign(form, {
    name: g.name,
    note: g.note || '',
    botId: g.bot?.id || null,
    userIds: (g.members || []).map((m) => m.id),
  })
  dialogVisible.value = true
}

async function handleSave() {
  if (!form.name.trim()) {
    ElMessage.warning('请填写分组名称')
    return
  }
  saving.value = true
  try {
    const payload = {
      name: form.name.trim(),
      note: form.note.trim(),
      botId: form.botId || null,
      userIds: form.userIds,
    }
    if (editingId.value) {
      await updateRobotGroup(editingId.value, payload)
      ElMessage.success('分组已更新')
    } else {
      await createRobotGroup(payload)
      ElMessage.success('分组已创建')
    }
    dialogVisible.value = false
    await loadData()
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleDelete(g) {
  try {
    await deleteRobotGroup(g.id)
    ElMessage.success('分组已删除')
    await loadData()
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err.message || '删除失败')
  }
}

onMounted(loadData)
</script>

<style scoped>
.robot-groups-container {
  padding: 20px;
}
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 20px;
}
.page-title {
  margin: 0 0 6px 0;
  font-size: 20px;
  font-weight: 600;
  color: #303133;
}
.page-desc {
  margin: 0;
  font-size: 13px;
  color: #909399;
}
.group-card {
  height: 100%;
}
.card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.group-name {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}
.meta-row {
  margin-bottom: 10px;
  font-size: 13px;
  display: flex;
  align-items: center;
}
.meta-label {
  color: #909399;
  width: 90px;
  flex-shrink: 0;
}
.meta-value {
  color: #606266;
}
.tag-hint {
  font-size: 11px;
  color: #909399;
  margin-left: 6px;
}
.members-preview {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed #ebeef5;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.member-tag {
  font-size: 11px;
}
.more-hint {
  font-size: 11px;
  color: #909399;
  margin-left: 4px;
}
.form-hint {
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
  margin-top: 4px;
}
</style>
