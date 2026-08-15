<template>
  <div class="page-container">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span>邮件中心</span>
          <el-button type="primary" size="small" @click="handleSave" :loading="saving">保存配置</el-button>
        </div>
      </template>

      <el-form :model="mailConfig" label-width="160px" style="max-width: 920px" v-loading="loading">
        <el-form-item label="启用邮件发送"><el-switch v-model="mailConfig.enabled" /></el-form-item>
        <el-form-item label="邮件服务商">
          <el-select v-model="mailConfig.provider" style="width: 240px">
            <el-option label="Postal（开源）" value="postal" />
            <el-option label="日志模式" value="log" />
          </el-select>
        </el-form-item>
        <el-form-item label="服务地址"><el-input v-model="mailConfig.baseUrl" /></el-form-item>
        <el-form-item label="API Key / 密码"><el-input v-model="mailConfig.apiKey" type="password" show-password placeholder="留空表示不更新" /></el-form-item>
        <el-form-item label="发件邮箱"><el-input v-model="mailConfig.fromAddress" /></el-form-item>
        <el-form-item label="发件人名称"><el-input v-model="mailConfig.fromName" /></el-form-item>
        <el-form-item label="前端回跳地址"><el-input v-model="mailConfig.frontendBaseUrl" /></el-form-item>
        <el-form-item label="重置密码主题"><el-input v-model="mailConfig.passwordReset.subject" /></el-form-item>
        <el-form-item label="邮箱验证主题"><el-input v-model="mailConfig.emailVerify.subject" /></el-form-item>
        <el-form-item label="测试邮箱"><el-input v-model="testMailAddress" placeholder="test@example.com" /></el-form-item>
        <el-form-item label="测试类型">
          <el-radio-group v-model="testMailKind">
            <el-radio-button label="passwordReset">密码重置</el-radio-button>
            <el-radio-button label="emailVerify">邮箱验证</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item>
          <el-button @click="handleTestMail" :loading="testingMail">测试发送</el-button>
        </el-form-item>
      </el-form>
    </el-card>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getMailConfig, saveMailConfig, testMailConfig } from '../api/admin'
import { defaultMailConfig } from '../settings/defaults'

const loading = ref(false)
const saving = ref(false)
const testingMail = ref(false)
const testMailAddress = ref('')
const testMailKind = ref('passwordReset')
const mailConfig = ref(JSON.parse(JSON.stringify(defaultMailConfig)))

async function loadMailConfig() {
  loading.value = true
  try {
    const res = await getMailConfig()
    if (res?.config) {
      mailConfig.value = {
        ...defaultMailConfig,
        ...res.config,
        apiKey: '',
      }
    }
  } catch (error) {
    ElMessage.error('加载邮件配置失败')
  } finally {
    loading.value = false
  }
}

async function handleSave() {
  saving.value = true
  try {
    const payload = {
      enabled: !!mailConfig.value.enabled,
      provider: mailConfig.value.provider,
      baseUrl: mailConfig.value.baseUrl,
      fromAddress: mailConfig.value.fromAddress,
      fromName: mailConfig.value.fromName,
      frontendBaseUrl: mailConfig.value.frontendBaseUrl,
      passwordReset: { subject: mailConfig.value.passwordReset.subject, html: mailConfig.value.passwordReset.html },
      emailVerify: { subject: mailConfig.value.emailVerify.subject, html: mailConfig.value.emailVerify.html },
    }
    if (mailConfig.value.apiKey) payload.apiKey = mailConfig.value.apiKey
    const saved = await saveMailConfig(payload)
    mailConfig.value = {
      ...defaultMailConfig,
      ...(saved?.config || payload),
      apiKey: '',
      apiKeySet: saved?.config?.apiKeySet ?? false,
    }
    ElMessage.success('邮件配置已保存')
  } catch (error) {
    ElMessage.error(error?.error || '保存失败')
  } finally {
    saving.value = false
  }
}

async function handleTestMail() {
  if (!testMailAddress.value) {
    ElMessage.warning('先填测试邮箱')
    return
  }
  testingMail.value = true
  try {
    const payload = {
      email: testMailAddress.value,
      kind: testMailKind.value,
      enabled: !!mailConfig.value.enabled,
      provider: mailConfig.value.provider,
      baseUrl: mailConfig.value.baseUrl,
      fromAddress: mailConfig.value.fromAddress,
      fromName: mailConfig.value.fromName,
      frontendBaseUrl: mailConfig.value.frontendBaseUrl,
      passwordReset: { subject: mailConfig.value.passwordReset.subject, html: mailConfig.value.passwordReset.html },
      emailVerify: { subject: mailConfig.value.emailVerify.subject, html: mailConfig.value.emailVerify.html },
    }
    if (mailConfig.value.apiKey) payload.apiKey = mailConfig.value.apiKey
    await testMailConfig(payload)
    ElMessage.success('测试邮件已发送')
  } catch (error) {
    ElMessage.error(error?.error || '测试发送失败')
  } finally {
    testingMail.value = false
  }
}

onMounted(loadMailConfig)
</script>

<style scoped>
.card-header { display:flex; align-items:center; justify-content:space-between; font-weight:600; }
</style>
