<template>
  <div class="page">
    <div class="card" style="margin-bottom:12px;">
      <div class="title">用户组权限管理（固定三组）</div>
      <div class="sub">用户组固定为：超级管理员组、管理员组、用户组</div>
    </div>

    <div class="card">
      <van-skeleton v-if="loading" title :row="4" />
      <van-empty v-else-if="roles.length===0" description="暂无权限配置" />

      <div v-else class="list">
        <div v-for="r in roles" :key="r.role" class="role-item">
          <div class="head">
            <div class="name">{{ roleLabel(r.role) }}</div>
            <div class="sub">{{ r.role }}</div>
          </div>

          <div class="perm-list">
            <label v-for="p in permissionOptions" :key="p.key" class="perm-row">
              <input
                type="checkbox"
                :disabled="r.role==='super_admin'"
                :checked="hasPerm(r, p.key)"
                @change="togglePerm(r, p.key, ($event.target as HTMLInputElement).checked)"
              />
              <span>{{ p.label }}</span>
              <code>{{ p.key }}</code>
            </label>
          </div>

          <div class="row2">
            <van-button size="small" type="primary" block :disabled="r.role==='super_admin'" @click="save(r)">保存权限</van-button>
            <van-button size="small" plain block @click="reset(r)">恢复默认</van-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { showToast } from 'vant'
import { ensureAdmin } from '../services/auth'
import { getPermissions, updateRolePermissions } from '../services/admin'

const loading = ref(false)
const roles = ref<any[]>([])
const permissionOptions = ref<any[]>([])

const defaults: Record<string, string[]> = {
  super_admin: ['*'],
  admin: ['admin.dashboard.view', 'admin.users.manage', 'admin.permissions.manage', 'admin.plans.manage'],
  user: [],
}

const roleLabel = (role: string) => ({
  super_admin: '超级管理员组',
  admin: '管理员组',
  user: '用户组',
}[role] || role)

const hasPerm = (r: any, key: string) => {
  if (r.role === 'super_admin') return true
  return (r._permissions || []).includes(key)
}

const togglePerm = (r: any, key: string, checked: boolean) => {
  const set = new Set((r._permissions || []).map((x: string) => String(x)))
  if (checked) set.add(key)
  else set.delete(key)
  r._permissions = [...set]
}

const load = async () => {
  loading.value = true
  try {
    await ensureAdmin()
    const res = await getPermissions()
    permissionOptions.value = res.permissionOptions || []
    roles.value = (res.roles || []).map((r: any) => ({ ...r, _permissions: [...(r.permissions || [])] }))
  } catch (e: any) {
    showToast(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

const save = async (r: any) => {
  try {
    await updateRolePermissions(r.role, r._permissions || [])
    showToast('已保存')
    await load()
  } catch (e: any) {
    showToast(e.message || '保存失败')
  }
}

const reset = (r: any) => {
  r._permissions = [...(defaults[r.role] || [])]
}

onMounted(load)
</script>

<style scoped>
.sub { color:#888; font-size:12px; }
.list { display:flex; flex-direction:column; gap:10px; }
.role-item { border:1px solid #eee; border-radius:10px; padding:10px; }
.head { display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; }
.name { font-weight:600; }
.perm-list { display:flex; flex-direction:column; gap:6px; }
.perm-row { display:flex; align-items:center; gap:8px; font-size:12px; }
.perm-row code { color:#888; font-size:11px; }
.row2 { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:10px; }
</style>
