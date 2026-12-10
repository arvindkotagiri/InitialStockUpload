import path from 'node:path'
import dotenv from 'dotenv'
import { createApp } from './app.js'

dotenv.config({ path: path.resolve(process.cwd(), '.env') })
dotenv.config({ path: path.resolve(process.cwd(), '../.env') })

const port = Number(process.env.PORT ?? 5000)
const app = createApp()

app.listen(port, () => {
  console.log(`Initial Stock Upload API listening on http://localhost:${port}`)
})
