<template>
  <div class="login">
    <el-card class="box">
      <h2>优仪普拉提 · 管理后台</h2>
      <el-form @submit.prevent>
        <el-form-item><el-input ref="usernameField" v-model="username" placeholder="账号" autocomplete="username" enterkeyhint="next" @keydown.enter="nextField" /></el-form-item>
        <el-form-item><el-input ref="passwordField" v-model="password" type="password" placeholder="密码" autocomplete="current-password" enterkeyhint="go" show-password @keydown.enter="submitPassword" /></el-form-item>
        <el-button type="primary" style="width:100%" :loading="submitting" @click="submit">登录</el-button>
      </el-form>
    </el-card>
  </div>
</template>
<script setup>
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../store/auth';
const router = useRouter();
const auth = useAuthStore();
const username = ref('');
const password = ref('');
const usernameField = ref(null);
const passwordField = ref(null);
const submitting = ref(false);

function isComposing(event) {
  return event.isComposing || event.keyCode === 229;
}

function nextField(event) {
  if (isComposing(event)) return;
  event.preventDefault();
  if (username.value) passwordField.value?.focus();
}

function submitPassword(event) {
  if (isComposing(event)) return;
  event.preventDefault();
  return submit();
}

async function submit() {
  if (submitting.value) return;
  if (!username.value || !password.value) {
    ElMessage.warning('请输入账号和密码');
    (username.value ? passwordField : usernameField).value?.focus();
    return;
  }
  submitting.value = true;
  try {
    await auth.login(username.value, password.value);
    await router.push('/dashboard');
  } catch {
    // 请求失败由统一处理器提示。
  } finally {
    submitting.value = false;
  }
}
</script>
<style scoped>
.login { height: 100vh; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #FAF7F2, #EFF3EC); }
.box { width: 380px; }
h2 { text-align: center; color: #5F7057; margin-bottom: 24px; }
</style>
