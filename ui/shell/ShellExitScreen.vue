<template>
  <div class="shell-exit-screen" role="alertdialog" aria-modal="true" data-testid="exit-screen">
    <div class="text-h5">{{ t('common.exitTitle') }}</div>
    <div class="text-body1 text-grey-5">
      {{ browserExit?.serverStopped ? t('common.exitServerStopped') : t('common.exitServerRuns') }}
    </div>
  </div>
</template>

<script setup lang="ts">
// linux-macos LMX6.9 (LMX-D3): последний экран программы в браузере. Стоит ВМЕСТО макета
// (`ShellLayout.vue`); выше плашек Quasar: они живут вне макета.
import { useI18n } from 'vue-i18n'

import { browserExit } from './browser-exit'

const { t } = useI18n()
</script>

<style scoped>
.shell-exit-screen {
  align-items: center;
  background: #121212;
  color: #fff;
  display: flex;
  flex-direction: column;
  gap: 12px;
  inset: 0;
  justify-content: center;
  padding: 24px;
  position: fixed;
  text-align: center;
  z-index: 10000;
}
</style>
