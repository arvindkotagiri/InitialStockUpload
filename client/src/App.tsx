import { Header } from './components/Header'
import { StockUpload } from './components/StockUpload'

function App() {
  return (
    <>
      <Header title="Initial Stock Upload" subtitle="Warehouse Inventory Management" />
      <StockUpload />
    </>
  )
}

export default App
