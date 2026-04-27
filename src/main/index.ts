import './bootstrap/registerSourceMaps'
import 'dotenv/config'
import '@shared/extensions'
import { MainProcessBootstrap } from './bootstrap/MainProcessBootstrap'

void new MainProcessBootstrap().start()
