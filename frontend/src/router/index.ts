import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import CrossModulePanel from '@/views/CrossModulePanel.vue'
import FaultWorkbench from '@/views/FaultWorkbench.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/cross-module', name: 'cross-module', component: CrossModulePanel },
    // 故障定位工作台（OTDR 衰减异常受理 / 回执 / 经办流转）
    { path: '/fault', name: 'fault-desk', component: FaultWorkbench },
    { path: '/fault-workbench', name: 'fault-workbench', component: FaultWorkbench },
    // 故障模块的通用登记台账仍保留
    { path: '/fault-records', name: 'fault-records', component: WorkbenchView, props: { moduleKey: 'fault' } },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
